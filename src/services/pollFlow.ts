// 오늘의 투표 흐름. DB/OpenAI 접근은 deps 로 주입받아 목으로 테스트한다. (supabase 를 직접 import 하지 않는다)
import { OPTION_A_TEXT, OPTION_B_TEXT, RECENT_DAYS } from '../ai/dailyPoll.js';
import type { PollContent } from '../ai/dailyPoll.js';
import { AppError } from '../lib/AppError.js';
import { addDays, buildPollView, kstDate, pickFallback } from './pollView.js';
import type { PollChoice, PollRecord, PollView, VoteCounts } from './pollView.js';

export interface PollDeps {
  findByDate(date: string): Promise<PollRecord | null>;
  listRecentQuestions(from: string, before: string): Promise<string[]>;
  // poll_date 가 이미 있으면 아무것도 하지 않는다 (on conflict do nothing)
  insertIfAbsent(poll: Omit<PollRecord, 'id'>): Promise<void>;
  // 실패하면 null. 던지지 않는다.
  // report 로 시도별 결과 코드를 받는다. (로그용, 선택)
  generate(recentQuestions: string[], date: string, report?: (attempts: string[]) => void): Promise<PollContent | null>;
  findVote(pollId: string, userId: string): Promise<PollChoice | null>;
  upsertVote(pollId: string, userId: string, choice: PollChoice): Promise<void>;
  countVotes(pollId: string): Promise<VoteCounts>;
  now(): Date;
  info(message: string): void;
  warn(message: string): void;
}

export interface PollFlow {
  getToday(userId: string): Promise<PollView>;
  vote(userId: string, choice: PollChoice): Promise<PollView>;
}

export function createPollFlow(deps: PollDeps): PollFlow {
  // 같은 날짜의 생성은 프로세스 안에서 한 번만 한다. (여러 인스턴스 사이는 unique + on conflict do nothing 이 맡는다)
  const inflight = new Map<string, Promise<PollRecord>>();

  async function create(date: string): Promise<PollRecord> {
    const existing = await deps.findByDate(date);
    if (existing) return existing;

    const recent = await deps.listRecentQuestions(addDays(date, -RECENT_DAYS), date);
    let attempts: string[] = [];
    let content = await deps.generate(recent, date, (a) => {
      attempts = a;
    });
    let source: PollRecord['source'] = 'llm';
    if (!content) {
      content = pickFallback(date, recent);
      source = 'fallback';
    }
    // 한 줄 로그: 최종 source, 시도 횟수, 시도별 결과 코드. 질문 본문과 사용자 정보는 넣지 않는다.
    const line = `[poll] date=${date} source=${source} attempts=${attempts.length} results=${attempts.join(',') || '-'}`;
    if (source === 'fallback') deps.warn(line);
    else deps.info(line);
    await deps.insertIfAbsent({
      pollDate: date,
      question: content.question,
      optionA: OPTION_A_TEXT,
      optionB: OPTION_B_TEXT,
      source,
    });
    // 동시에 다른 인스턴스가 먼저 저장했으면 그쪽 질문이 남는다. 항상 저장된 행을 다시 읽어서 쓴다.
    const saved = await deps.findByDate(date);
    if (!saved) throw new AppError(503, 'DB_UNAVAILABLE', '일시적으로 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
    return saved;
  }

  async function ensurePoll(date: string): Promise<PollRecord> {
    const existing = await deps.findByDate(date);
    if (existing) return existing;
    let pending = inflight.get(date);
    if (!pending) {
      pending = create(date).finally(() => inflight.delete(date));
      inflight.set(date, pending);
    }
    return pending;
  }

  // 투표와 조회는 모두 "요청 시점 KST 오늘" 의 질문에만 적용한다.
  async function view(poll: PollRecord, userId: string): Promise<PollView> {
    const [myChoice, counts] = await Promise.all([deps.findVote(poll.id, userId), deps.countVotes(poll.id)]);
    return buildPollView(poll, myChoice, counts);
  }

  return {
    async getToday(userId) {
      const poll = await ensurePoll(kstDate(deps.now()));
      return view(poll, userId);
    },
    async vote(userId, choice) {
      const poll = await ensurePoll(kstDate(deps.now()));
      const current = await deps.findVote(poll.id, userId);
      if (current !== choice) await deps.upsertVote(poll.id, userId, choice);
      return view(poll, userId);
    },
  };
}
