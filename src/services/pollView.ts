import type { PollContent } from '../ai/dailyPoll.js';
import { normalizePollText } from '../ai/dailyPoll.js';
import { FALLBACK_POLLS } from './pollFallback.js';

export const POLL_CHOICES = ['a', 'b'] as const;
export type PollChoice = (typeof POLL_CHOICES)[number];

export interface PollRecord {
  id: string;
  pollDate: string;
  question: string;
  optionA: string;
  optionB: string;
  source: 'llm' | 'fallback';
}

export interface VoteCounts {
  a: number;
  b: number;
}

export interface ChoiceResult {
  count: number;
  percent: number;
}

export interface PollView {
  id: string;
  date: string;
  question: string;
  options: { key: PollChoice; text: string }[];
  myChoice: PollChoice | null;
  totalVotes: number;
  results: { a: ChoiceResult; b: ChoiceResult } | null;
}

// 한국시간(KST, UTC+9) 날짜 YYYY-MM-DD. 서버 시간대와 무관하게 UTC 시각에서 계산한다. (한국은 서머타임이 없다)
export function kstDate(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

// a = round(a / total x 100), b = 100 - a 로 합계를 항상 100 으로 맞춘다. 0표면 0 / 0.
export function percentages(counts: VoteCounts): { a: number; b: number } {
  const total = counts.a + counts.b;
  if (total === 0) return { a: 0, b: 0 };
  const a = Math.round((counts.a / total) * 100);
  return { a, b: 100 - a };
}

// 투표 전(myChoice 없음)에는 results 를 주지 않는다. totalVotes 는 항상 준다.
export function buildPollView(poll: PollRecord, myChoice: PollChoice | null, counts: VoteCounts): PollView {
  const pct = percentages(counts);
  return {
    id: poll.id,
    date: poll.pollDate,
    question: poll.question,
    options: [
      { key: 'a', text: poll.optionA },
      { key: 'b', text: poll.optionB },
    ],
    myChoice,
    totalVotes: counts.a + counts.b,
    results: myChoice ? { a: { count: counts.a, percent: pct.a }, b: { count: counts.b, percent: pct.b } } : null,
  };
}

// 날짜로 시작 위치를 정하고, 최근 질문에 없는 첫 예비 질문을 고른다. 모두 쓴 상태(목록이 14개 이하일 때만 가능)면 시작 위치 것을 쓴다.
export function pickFallback(date: string, recentQuestions: string[], list: readonly PollContent[] = FALLBACK_POLLS): PollContent {
  const day = Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 86_400_000);
  const start = ((day % list.length) + list.length) % list.length;
  const used = new Set(recentQuestions.map(normalizePollText));
  for (let i = 0; i < list.length; i += 1) {
    const item = list[(start + i) % list.length];
    if (!used.has(normalizePollText(item.question))) return item;
  }
  return list[start];
}
