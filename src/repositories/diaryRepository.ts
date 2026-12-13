import { supabase } from '../lib/supabase.js';

export interface DiaryRow {
  id: string;
  date: string;
  title: string | null;
  content: string;
  mood: string | null;
  source: 'manual' | 'ai_message';
  message_id: string | null;
  created_at: string;
  updated_at: string;
  // AI 분석(jsonb 객체)과 저장 시각. 분석이 없으면 둘 다 null
  analysis: unknown;
  analyzed_at: string | null;
}

// user_id 는 가져오지 않는다. 모든 쿼리는 user_id 로 한정한다. (service role 이라 RLS 가 막아주지 않는다)
const COLUMNS = 'id, date, title, content, mood, source, message_id, created_at, updated_at, analysis, analyzed_at';

export interface NewDiary {
  userId: string;
  date: string;
  title: string | null;
  content: string;
  mood: string | null;
  source: 'manual' | 'ai_message';
  messageId: string | null;
}

// analysis / analyzed_at 은 content·mood 가 바뀌어 분석을 비울 때만 null 로 쓴다.
export type DiaryColumns = Partial<{
  date: string;
  title: string | null;
  content: string;
  mood: string | null;
  analysis: null;
  analyzed_at: null;
}>;

export async function insert(diary: NewDiary): Promise<DiaryRow> {
  const { data, error } = await supabase
    .from('diaries')
    .insert({
      user_id: diary.userId,
      date: diary.date,
      title: diary.title,
      content: diary.content,
      mood: diary.mood,
      source: diary.source,
      message_id: diary.messageId,
    })
    .select(COLUMNS)
    .single<DiaryRow>();
  if (error || !data) throw error ?? new Error('Diary insert returned no row');
  return data;
}

export async function listOwned(
  userId: string,
  opts: { from?: string; to?: string; limit: number },
): Promise<DiaryRow[]> {
  let query = supabase
    .from('diaries')
    .select(COLUMNS)
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(opts.limit);
  if (opts.from) query = query.gte('date', opts.from);
  if (opts.to) query = query.lte('date', opts.to);
  const { data, error } = await query.returns<DiaryRow[]>();
  if (error) throw error;
  return data ?? [];
}

export async function findOwned(userId: string, id: string): Promise<DiaryRow | null> {
  const { data, error } = await supabase
    .from('diaries')
    .select(COLUMNS)
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle<DiaryRow>();
  if (error) throw error;
  return data;
}

// updated_at 은 DB 트리거가 갱신한다. 내 일기가 아니면 null.
export async function updateOwned(userId: string, id: string, columns: DiaryColumns): Promise<DiaryRow | null> {
  const { data, error } = await supabase
    .from('diaries')
    .update(columns)
    .eq('id', id)
    .eq('user_id', userId)
    .select(COLUMNS)
    .maybeSingle<DiaryRow>();
  if (error) throw error;
  return data;
}

// 분석을 저장한다. 분석한 content/mood 와 지금 값이 둘 다 같을 때만 저장하고, 아니면(수정됐거나 삭제됨) null.
// (분석하는 동안 일기가 수정되어 오래된 분석이 남는 것을 막는다)
export async function saveAnalysisIfUnchanged(
  userId: string,
  id: string,
  expected: { content: string; mood: string | null },
  analysis: object,
  analyzedAt: string,
): Promise<DiaryRow | null> {
  const base = supabase
    .from('diaries')
    .update({ analysis, analyzed_at: analyzedAt })
    .eq('id', id)
    .eq('user_id', userId)
    .eq('content', expected.content);
  const filtered = expected.mood === null ? base.is('mood', null) : base.eq('mood', expected.mood);
  const { data, error } = await filtered.select(COLUMNS).maybeSingle<DiaryRow>();
  if (error) throw error;
  return data;
}

// 삭제된 행이 없으면 false (내 일기가 아니거나 없음)
export async function deleteOwned(userId: string, id: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('diaries')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

// XP 가 걸린 쓰기는 Postgres 함수(supabase/007_diary_xp_functions.sql)가 한 트랜잭션으로 처리한다.
// 에러는 가공하지 않고 그대로 던진다. (외부 장애 분류는 errorHandler 가 맡는다)

// 함수가 돌려주는 user_stats 변화. xp_before/xp_after 는 경험치, 나머지는 반영 뒤의 값이다.
export interface StatsSnapshot {
  xp_before: number;
  xp_after: number;
  streak: number;
  last_active_date: string | null;
}

export interface CreateDiaryResult extends StatsSnapshot {
  diary: DiaryRow;
  awarded: boolean;
}

export interface DeleteDiaryResult extends StatsSnapshot {
  deleted: boolean;
  revoked: number;
}

export interface MoveDiaryResult extends StatsSnapshot {
  diary: DiaryRow;
  awarded: boolean;
  revoked: number;
}

function rpcResult<T>(data: unknown): T {
  if (typeof data !== 'object' || data === null) throw new Error('Diary RPC returned no result');
  return data as T;
}

export async function createWithXp(diary: NewDiary): Promise<CreateDiaryResult> {
  const { data, error } = await supabase.rpc('create_diary', {
    p_user_id: diary.userId,
    p_date: diary.date,
    p_content: diary.content,
    p_mood: diary.mood,
    p_source: diary.source,
    p_message_id: diary.messageId,
    p_title: diary.title,
  });
  if (error) throw error;
  return rpcResult<CreateDiaryResult>(data);
}

export async function deleteWithXp(userId: string, id: string): Promise<DeleteDiaryResult> {
  const { data, error } = await supabase.rpc('delete_diary', { p_user_id: userId, p_id: id });
  if (error) throw error;
  return rpcResult<DeleteDiaryResult>(data);
}

// 날짜가 바뀌는 수정. 내 일기가 없으면 null.
export async function moveDateWithXp(
  userId: string,
  id: string,
  columns: DiaryColumns,
): Promise<MoveDiaryResult | null> {
  const { data, error } = await supabase.rpc('move_diary_date', {
    p_user_id: userId,
    p_id: id,
    p_patch: columns,
  });
  if (error) throw error;
  return data === null ? null : rpcResult<MoveDiaryResult>(data);
}

// 기간 안의 일기 날짜 목록 (캘린더 요약용). 내용은 가져오지 않는다. 한 번에 최대 CALENDAR_ROW_LIMIT 건.
export const CALENDAR_ROW_LIMIT = 1000;

export async function listDatesInRange(userId: string, from: string, to: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('diaries')
    .select('date')
    .eq('user_id', userId)
    .gte('date', from)
    .lte('date', to)
    .order('date', { ascending: true })
    .limit(CALENDAR_ROW_LIMIT)
    .returns<{ date: string }[]>();
  if (error) throw error;
  return (data ?? []).map((row) => row.date);
}
