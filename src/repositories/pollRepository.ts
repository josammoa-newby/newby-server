import { supabase } from '../lib/supabase.js';
import type { PollChoice, PollRecord, VoteCounts } from '../services/pollView.js';

// 오늘의 투표. 모든 쓰기는 서버(service role)만 한다. 투표 쿼리는 항상 user_id 로 한정한다.

interface PollRow {
  id: string;
  poll_date: string;
  question: string;
  option_a: string;
  option_b: string;
  source: 'llm' | 'fallback';
}

const COLUMNS = 'id, poll_date, question, option_a, option_b, source';

function toRecord(row: PollRow): PollRecord {
  return {
    id: row.id,
    pollDate: row.poll_date,
    question: row.question,
    optionA: row.option_a,
    optionB: row.option_b,
    source: row.source,
  };
}

export async function findByDate(date: string): Promise<PollRecord | null> {
  const { data, error } = await supabase.from('polls').select(COLUMNS).eq('poll_date', date).maybeSingle<PollRow>();
  if (error) throw error;
  return data ? toRecord(data) : null;
}

// from 이상 before 미만 날짜의 질문 (최근 질문 중복 회피용)
export async function listRecentQuestions(from: string, before: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('polls')
    .select('question')
    .gte('poll_date', from)
    .lt('poll_date', before)
    .order('poll_date', { ascending: false })
    .returns<{ question: string }[]>();
  if (error) throw error;
  return (data ?? []).map((row) => row.question);
}

// poll_date 가 이미 있으면(다른 요청이 먼저 저장) 아무것도 하지 않는다. (on conflict do nothing)
export async function insertIfAbsent(poll: Omit<PollRecord, 'id'>): Promise<void> {
  const { error } = await supabase.from('polls').upsert(
    {
      poll_date: poll.pollDate,
      question: poll.question,
      option_a: poll.optionA,
      option_b: poll.optionB,
      source: poll.source,
    },
    { onConflict: 'poll_date', ignoreDuplicates: true },
  );
  if (error) throw error;
}

export async function findVote(pollId: string, userId: string): Promise<PollChoice | null> {
  const { data, error } = await supabase
    .from('poll_votes')
    .select('choice')
    .eq('poll_id', pollId)
    .eq('user_id', userId)
    .maybeSingle<{ choice: PollChoice }>();
  if (error) throw error;
  return data?.choice ?? null;
}

export async function upsertVote(pollId: string, userId: string, choice: PollChoice): Promise<void> {
  const { error } = await supabase
    .from('poll_votes')
    .upsert(
      { poll_id: pollId, user_id: userId, choice, updated_at: new Date().toISOString() },
      { onConflict: 'poll_id,user_id' },
    );
  if (error) throw error;
}

async function countChoice(pollId: string, choice: PollChoice): Promise<number> {
  const { count, error } = await supabase
    .from('poll_votes')
    .select('poll_id', { count: 'exact', head: true })
    .eq('poll_id', pollId)
    .eq('choice', choice);
  if (error) throw error;
  return count ?? 0;
}

export async function countVotes(pollId: string): Promise<VoteCounts> {
  const [a, b] = await Promise.all([countChoice(pollId, 'a'), countChoice(pollId, 'b')]);
  return { a, b };
}
