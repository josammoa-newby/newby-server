import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import {
  buildPollContent,
  buildPollSystemPrompt,
  checkQuestion,
  CALL_TIMEOUT_MS,
  generatePoll,
  getPollSchema,
  OPTION_A_TEXT,
  OPTION_B_TEXT,
  parsePoll,
  pickTopicSeed,
  TOPIC_SEEDS,
  TOTAL_TIMEOUT_MS,
  validateQuestion,
} from '../ai/dailyPoll.js';
import { findStrictViolations } from '../ai/strictSchema.js';
import type { PollContent } from '../ai/dailyPoll.js';
import type { OpenAiClient } from '../ai/openai.js';
import { AppError } from '../lib/AppError.js';
import { FALLBACK_POLLS } from './pollFallback.js';
import { createPollFlow } from './pollFlow.js';
import type { PollDeps } from './pollFlow.js';
import { validateVote } from './pollValidation.js';
import { addDays, buildPollView, kstDate, percentages, pickFallback } from './pollView.js';
import type { PollChoice, PollRecord } from './pollView.js';

const GOOD: PollContent = { question: '점심은 동료와 함께 먹는 게 편하다?' };

function makeDeps(overrides: Partial<PollDeps> = {}, startAt = '2026-12-14T03:00:00Z') {
  const state = {
    polls: [] as PollRecord[],
    votes: new Map<string, PollChoice>(),
    generateCalls: 0,
    inserts: 0,
    warns: [] as string[],
    infos: [] as string[],
    nowIso: startAt,
  };
  const deps: PollDeps = {
    findByDate: async (date) => state.polls.find((p) => p.pollDate === date) ?? null,
    listRecentQuestions: async (from, before) =>
      state.polls.filter((p) => p.pollDate >= from && p.pollDate < before).map((p) => p.question),
    insertIfAbsent: async (poll) => {
      state.inserts += 1;
      if (state.polls.some((p) => p.pollDate === poll.pollDate)) return;
      state.polls.push({ id: `poll-${state.polls.length + 1}`, ...poll });
    },
    generate: async () => {
      state.generateCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return GOOD;
    },
    findVote: async (pollId, userId) => state.votes.get(`${pollId}:${userId}`) ?? null,
    upsertVote: async (pollId, userId, choice) => {
      state.votes.set(`${pollId}:${userId}`, choice);
    },
    countVotes: async (pollId) => {
      const counts = { a: 0, b: 0 };
      for (const [key, choice] of state.votes) if (key.startsWith(`${pollId}:`)) counts[choice] += 1;
      return counts;
    },
    now: () => new Date(state.nowIso),
    info: (m) => state.infos.push(m),
    warn: (m) => state.warns.push(m),
    ...overrides,
  };
  return { state, deps };
}

describe('KST 날짜', () => {
  it('UTC 14:59:59 는 같은 날, 15:00:00 은 다음 날', () => {
    assert.equal(kstDate(new Date('2026-12-14T14:59:59Z')), '2026-12-14');
    assert.equal(kstDate(new Date('2026-12-14T15:00:00Z')), '2026-12-15');
    assert.equal(kstDate(new Date('2026-12-14T00:00:00Z')), '2026-12-14');
    assert.equal(kstDate(new Date('2026-12-31T15:00:00Z')), '2027-01-01');
  });

  it('자정 경계: 요청 시점의 KST 오늘 질문에만 투표가 들어간다', async () => {
    const { state, deps } = makeDeps({}, '2026-12-14T14:59:59Z');
    const flow = createPollFlow(deps);
    const before = await flow.vote('u1', 'a');
    assert.equal(before.date, '2026-12-14');
    state.nowIso = '2026-12-14T15:00:00Z';
    const after = await flow.getToday('u1');
    assert.equal(after.date, '2026-12-15');
    assert.notEqual(after.id, before.id);
    assert.equal(after.myChoice, null);
    assert.equal(after.results, null);
  });
});

describe('생성', () => {
  it('같은 날짜 동시 호출은 LLM 과 INSERT 를 한 번만 한다 (single-flight)', async () => {
    const { state, deps } = makeDeps();
    const flow = createPollFlow(deps);
    const views = await Promise.all(['u1', 'u2', 'u3', 'u4', 'u5'].map((u) => flow.getToday(u)));
    assert.equal(state.generateCalls, 1);
    assert.equal(state.inserts, 1);
    assert.equal(new Set(views.map((v) => v.id)).size, 1);
    // 이미 있으면 다시 만들지 않는다
    await flow.getToday('u1');
    assert.equal(state.generateCalls, 1);
  });

  it('GET 과 PUT 이 동시에 와도 한 번만 만든다', async () => {
    const { state, deps } = makeDeps();
    const flow = createPollFlow(deps);
    await Promise.all([flow.getToday('u1'), flow.vote('u2', 'a'), flow.vote('u3', 'b')]);
    assert.equal(state.generateCalls, 1);
  });

  it('생성이 실패하면 single-flight 가 풀려 다음 요청이 다시 시도한다', async () => {
    let fail = true;
    const { state, deps } = makeDeps();
    const original = deps.findByDate;
    deps.findByDate = async (date) => {
      if (fail) throw new Error('db down');
      return original(date);
    };
    const flow = createPollFlow(deps);
    await assert.rejects(() => flow.getToday('u1'));
    fail = false;
    const view = await flow.getToday('u1');
    assert.equal(view.question, GOOD.question);
    assert.equal(state.generateCalls, 1);
  });

  it('LLM 이 null 을 주면 예비 질문(fallback)을 저장하고 500 을 내지 않는다', async () => {
    const { state, deps } = makeDeps({ generate: async () => null });
    const view = await createPollFlow(deps).getToday('u1');
    assert.equal(state.polls[0].source, 'fallback');
    assert.ok(FALLBACK_POLLS.some((p) => p.question === view.question));
    assert.equal(state.warns.length, 1);
  });

  it('LLM 질문은 source=llm 으로 저장한다', async () => {
    const { state, deps } = makeDeps();
    await createPollFlow(deps).getToday('u1');
    assert.equal(state.polls[0].source, 'llm');
  });

  it('다른 인스턴스가 먼저 저장했으면 그 질문을 쓴다 (on conflict do nothing 후 재조회)', async () => {
    const { state, deps } = makeDeps();
    const insert = deps.insertIfAbsent;
    deps.insertIfAbsent = async (poll) => {
      state.polls.push({ id: 'other', pollDate: poll.pollDate, question: '먼저 저장된 질문', optionA: 'x', optionB: 'y', source: 'llm' });
      await insert(poll);
    };
    const view = await createPollFlow(deps).getToday('u1');
    assert.equal(view.id, 'other');
    assert.equal(view.question, '먼저 저장된 질문');
  });

  it('저장 후 재조회에도 없으면 503 DB_UNAVAILABLE', async () => {
    const { deps } = makeDeps({ insertIfAbsent: async () => {} });
    await assert.rejects(
      () => createPollFlow(deps).getToday('u1'),
      (err) => err instanceof AppError && err.status === 503 && err.code === 'DB_UNAVAILABLE',
    );
  });

  it('최근 14일 질문을 LLM 에 넘긴다 (오늘 이후와 14일 밖은 제외)', async () => {
    const { state, deps } = makeDeps();
    for (const [i, date] of ['2026-11-29', '2026-11-30', '2026-12-13'].entries()) {
      state.polls.push({ id: `p${i}`, pollDate: date, question: `질문 ${date}`, optionA: 'a', optionB: 'b', source: 'llm' });
    }
    let seen: string[] = [];
    deps.generate = async (recent) => {
      seen = recent;
      return GOOD;
    };
    await createPollFlow(deps).getToday('u1');
    assert.deepEqual(seen.sort(), ['질문 2026-11-30', '질문 2026-12-13']);
  });
});

function clientReturning(...answers: (string | Error | 'hang')[]): { client: OpenAiClient; calls: () => number } {
  let calls = 0;
  const client: OpenAiClient = {
    async generateJson() {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      if (answer === 'hang') return new Promise<string>(() => {});
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { client, calls: () => calls };
}

const goodJson = JSON.stringify(GOOD);

describe('LLM 호출 (generatePoll)', () => {
  it('형식 오류 뒤 정상 응답이면 재시도로 성공한다', async () => {
    const { client, calls } = clientReturning('not json', goodJson);
    const result = await generatePoll([], () => client);
    assert.deepEqual(result, GOOD);
    assert.equal(calls(), 2);
  });

  it('형식 오류가 계속되면 처음 + 재시도 2회 = 3번 호출 후 null', async () => {
    const { client, calls } = clientReturning('not json');
    assert.equal(await generatePoll([], () => client), null);
    assert.equal(calls(), 3);
  });

  it('예외가 나도 재시도하고, 끝내 실패하면 null (던지지 않음)', async () => {
    const { client, calls } = clientReturning(new Error('boom'));
    assert.equal(await generatePoll([], () => client), null);
    assert.equal(calls(), 3);
  });

  it('클라이언트 생성 실패(키 없음)도 null', async () => {
    const result = await generatePoll([], () => {
      throw new AppError(500, 'AI_NOT_CONFIGURED', 'x');
    });
    assert.equal(result, null);
  });

  it('응답이 멈추면 타임아웃 후 null', async () => {
    const { client, calls } = clientReturning('hang');
    const started = Date.now();
    const result = await generatePoll([], () => client, { callTimeoutMs: 20, totalTimeoutMs: 1000 });
    assert.equal(result, null);
    assert.equal(calls(), 3);
    assert.ok(Date.now() - started < 1000);
  });

  it('타임아웃 뒤 정상 응답이면 성공한다', async () => {
    const { client } = clientReturning('hang', goodJson);
    assert.deepEqual(await generatePoll([], () => client, { callTimeoutMs: 20 }), GOOD);
  });

  it('전체 시간을 넘기면 더 호출하지 않는다', async () => {
    const { client, calls } = clientReturning('not json');
    let t = 0;
    const result = await generatePoll([], () => client, { totalTimeoutMs: 100, now: () => (t += 60) });
    assert.equal(result, null);
    assert.ok(calls() < 3);
  });

  it('최근 질문과 같은 질문이 나오면(공백, 대소문자 무시) 재시도한다', async () => {
    const dup = JSON.stringify({ question: '점심은  동료와 함께 먹는 게 편하다?' });
    const fresh = JSON.stringify({ question: '회의에서 내 의견을 먼저 말하는 편이다?' });
    const { client, calls } = clientReturning(dup, fresh);
    const result = await generatePoll([GOOD.question], () => client);
    assert.equal(result?.question, '회의에서 내 의견을 먼저 말하는 편이다?');
    assert.equal(calls(), 2);
  });

  it('최근 질문을 프롬프트에 넣고, 요청에는 스키마와 low effort 모델 설정을 쓴다', async () => {
    let params: Parameters<OpenAiClient['generateJson']>[0] | undefined;
    const client: OpenAiClient = {
      async generateJson(p) {
        params = p;
        return goodJson;
      },
    };
    await generatePoll(['어제 질문입니다'], () => client);
    assert.ok(params);
    assert.match(params.messages[0].text, /어제 질문입니다/);
    assert.equal(params.schemaName, 'daily_poll');
    assert.equal(params.reasoningEffort, 'low');
  });
});

describe('시간 제한 (가짜 시계)', () => {
  const flush = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  };

  it('기본값: 호출 6초, 전체 10초', () => {
    assert.equal(CALL_TIMEOUT_MS, 6_000);
    assert.equal(TOTAL_TIMEOUT_MS, 10_000);
  });

  it('첫 호출이 6초 넘게 지연 → 남은 4초로 재시도 → 그래도 실패 → null (전체 10초 이내)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let clock = 0;
    const timeouts: number[] = [];
    const client: OpenAiClient = {
      async generateJson(params) {
        timeouts.push(params.timeoutMs);
        return new Promise<string>(() => {});
      },
    };
    let result: PollContent | null | undefined;
    const run = generatePoll([], () => client, { now: () => clock }).then((r) => {
      result = r;
    });
    await flush();
    assert.deepEqual(timeouts, [6_000]);
    clock += 6_000;
    t.mock.timers.tick(6_000);
    await flush();
    assert.deepEqual(timeouts, [6_000, 4_000], '재시도는 남은 시간(4초)만 쓴다');
    clock += 4_000;
    t.mock.timers.tick(4_000);
    await flush();
    await run;
    assert.equal(result, null);
    assert.equal(timeouts.length, 2, '남은 시간이 없으면 더 호출하지 않는다');
    assert.ok(clock <= TOTAL_TIMEOUT_MS);
  });

  it('첫 호출이 6초 넘게 지연돼도 재시도가 4초 안에 성공하면 그 결과를 쓴다', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let clock = 0;
    let calls = 0;
    const client: OpenAiClient = {
      async generateJson() {
        calls += 1;
        if (calls === 1) return new Promise<string>(() => {});
        return goodJson;
      },
    };
    let result: PollContent | null | undefined;
    const run = generatePoll([], () => client, { now: () => clock }).then((r) => {
      result = r;
    });
    await flush();
    clock += 6_000;
    t.mock.timers.tick(6_000);
    await flush();
    await run;
    assert.deepEqual(result, GOOD);
    assert.equal(calls, 2);
  });

  it('호출이 빨리 실패해도 총 시간은 10초를 넘기지 않는다 (남은 시간이 0 이하면 호출 중단)', async () => {
    let clock = 0;
    let calls = 0;
    const client: OpenAiClient = {
      async generateJson() {
        calls += 1;
        clock += 5_000;
        throw new Error('boom');
      },
    };
    assert.equal(await generatePoll([], () => client, { now: () => clock }), null);
    assert.equal(calls, 2);
    assert.ok(clock <= TOTAL_TIMEOUT_MS);
  });

  it('타임아웃으로 fallback 이 되면 flow 는 예비 질문을 저장한다', async () => {
    const { state, deps } = makeDeps({ generate: async () => null });
    await createPollFlow(deps).getToday('u1');
    assert.equal(state.polls[0].source, 'fallback');
  });
});

describe('주제 씨앗', () => {
  it('12개 이상이고 서로 다르며 모두 짧은 상수 문자열이다', () => {
    assert.ok(TOPIC_SEEDS.length >= 12);
    assert.equal(new Set(TOPIC_SEEDS).size, TOPIC_SEEDS.length);
    for (const seed of TOPIC_SEEDS) assert.ok(seed.length > 0 && seed.length <= 40 && !/[\u0000-\u001f]/.test(seed));
  });

  it('같은 날짜는 항상 같은 씨앗', () => {
    for (const date of ['2026-12-14', '2027-01-01', '2026-02-28']) assert.equal(pickTopicSeed(date), pickTopicSeed(date));
  });

  it('연속 12일(그 이상)은 모두 다른 씨앗', () => {
    for (const start of ['2026-12-14', '2026-12-31', '2027-02-20']) {
      const picked = Array.from({ length: TOPIC_SEEDS.length }, (_, i) => pickTopicSeed(addDays(start, i)));
      assert.equal(new Set(picked).size, TOPIC_SEEDS.length, start);
      assert.equal(new Set(picked.slice(0, 12)).size, 12);
    }
  });

  it('프롬프트에 오늘의 주제 방향이 들어가고, 씨앗이 없으면 줄 자체가 없다', () => {
    const seed = pickTopicSeed('2026-12-14');
    assert.match(buildPollContent(['어제 질문'], seed), new RegExp(`^오늘의 주제 방향: ${seed.replace(/[()]/g, '\\$&')}\n`));
    assert.ok(!buildPollContent(['어제 질문']).includes('오늘의 주제 방향'));
  });

  it('generatePoll 이 LLM 요청 본문에 씨앗과 최근 질문을 함께 넣는다', async () => {
    let text = '';
    let instructions = '';
    const client: OpenAiClient = {
      async generateJson(p) {
        text = p.messages[0].text;
        instructions = p.instructions;
        return goodJson;
      },
    };
    await generatePoll(['어제 질문입니다'], () => client, { topic: pickTopicSeed('2026-12-14') });
    assert.ok(text.includes(`오늘의 주제 방향: ${pickTopicSeed('2026-12-14')}`));
    assert.ok(text.includes('어제 질문입니다'));
    for (const word of ['정치', '종교', '성별', '외모', '실존 인물']) assert.ok(instructions.includes(word), word);
  });

  it('flow 가 LLM 호출에 오늘 날짜를 넘긴다', async () => {
    const { deps } = makeDeps();
    let seen = '';
    deps.generate = async (_recent, date) => {
      seen = date;
      return GOOD;
    };
    await createPollFlow(deps).getToday('u1');
    assert.equal(seen, '2026-12-14');
  });
});

describe('LLM 응답 검증 (parsePoll, validateQuestion)', () => {
  const make = (o: Partial<Record<string, unknown>>) => JSON.stringify({ ...GOOD, ...o });

  it('스키마는 question 하나뿐이다 (strict 규칙 통과)', () => {
    const schema = getPollSchema();
    assert.deepEqual(Object.keys(schema.properties), ['question']);
    assert.deepEqual(schema.required, ['question']);
    assert.deepEqual(findStrictViolations(schema), []);
  });

  it('선택지 상수는 그렇다(O), 아니다(X)', () => {
    assert.equal(OPTION_A_TEXT, '그렇다');
    assert.equal(OPTION_B_TEXT, '아니다');
  });

  it('정상 값은 앞뒤 공백을 제거해 돌려준다', () => {
    assert.deepEqual(parsePoll(make({ question: ' 퇴근 직전 받은 업무는 바로 끝내야 한다? ' })), { question: '퇴근 직전 받은 업무는 바로 끝내야 한다?' });
  });

  it('응답에 선택지 필드가 섞여 있어도 질문만 쓴다', () => {
    assert.deepEqual(parsePoll(make({ optionA: '가', optionB: '나' })), GOOD);
  });

  it('길이 경계: 8자 이상 60자 이하 (코드 포인트 기준)', () => {
    assert.ok(parsePoll(make({ question: `${'가'.repeat(7)}?` })));
    assert.equal(parsePoll(make({ question: `${'가'.repeat(6)}?` })), null);
    assert.ok(parsePoll(make({ question: `${'가'.repeat(59)}?` })));
    assert.equal(parsePoll(make({ question: `${'가'.repeat(60)}?` })), null);
    assert.equal(parsePoll(make({ question: '   ' })), null);
    // 이모지는 UTF-16 으로 2칸이지만 코드 포인트로는 1자
    assert.ok(parsePoll(make({ question: `${'😀'.repeat(7)}?` })));
    assert.equal(parsePoll(make({ question: `${'😀'.repeat(6)}?` })), null);
  });

  it('물음표(?)로 끝나야 한다', () => {
    assert.equal(parsePoll(make({ question: '퇴근 후 업무 연락은 받지 않는 게 당연하다' })), null);
    assert.equal(parsePoll(make({ question: '퇴근 후 업무 연락은 받지 않는 게 당연하다.' })), null);
    assert.equal(parsePoll(make({ question: '퇴근 후 업무 연락은 받지 않는다? 정말로' })), null);
    assert.ok(parsePoll(make({ question: '퇴근 후 업무 연락은 받지 않는 게 당연하다 ?' })));
  });

  it('제어문자(개행, 탭)가 있으면 거부', () => {
    assert.equal(parsePoll(make({ question: '두 줄로\n나뉜 질문입니다?' })), null);
    assert.equal(parsePoll(make({ question: '탭이\t들어간 질문입니다?' })), null);
  });

  it('선택지를 나열하는 형식은 거부 (vs, 또는, 혹은, 아니면, A냐 B냐)', () => {
    for (const question of [
      '점심은 팀과 함께 vs 혼자 먹기?',
      '점심은 팀과 VS. 혼자 먹기?',
      '점심은 팀과 함께 또는 혼자 먹기?',
      '점심은 팀과 함께 혹은 혼자 먹기?',
      '점심은 팀과 함께 아니면 혼자 먹기?',
      '팀과 먹냐 혼자 먹냐?',
      '메신저가 좋냐, 전화가 좋냐?',
    ]) {
      assert.equal(parsePoll(make({ question })), null, question);
    }
  });

  it('선택지 나열이 아닌 평범한 문장은 통과 (오탐 없음)', () => {
    for (const question of [
      '점심시간만큼은 동료와 함께 먹는 게 편하다?',
      '업무 요청은 말보다 메신저로 받는 게 더 편하다?',
      '회의가 없는 날이 오히려 일이 더 잘된다?',
    ]) {
      assert.ok(parsePoll(make({ question })), question);
    }
  });

  it('최근 질문과 같으면 거부 (공백 무시)', () => {
    assert.equal(parsePoll(make({}), [GOOD.question]), null);
    assert.equal(parsePoll(make({}), [' 점심은 동료와  함께 먹는 게 편하다? ']), null);
    assert.ok(parsePoll(make({}), ['전혀 다른 질문입니다?']));
  });

  it('필드 누락, 문자열이 아닌 값, 배열, JSON 아님은 거부', () => {
    assert.equal(parsePoll(JSON.stringify({ optionA: 'a' })), null);
    assert.equal(parsePoll(make({ question: 1 })), null);
    assert.equal(parsePoll(make({ question: null })), null);
    assert.equal(parsePoll('[]'), null);
    assert.equal(parsePoll('null'), null);
    assert.equal(parsePoll(''), null);
  });
});

describe('저장되는 선택지', () => {
  it('LLM 질문도 fallback 질문도 option_a=그렇다, option_b=아니다 로 저장되고 응답 형식은 그대로다', async () => {
    for (const generate of [async () => GOOD, async () => null]) {
      const { state, deps } = makeDeps({ generate });
      const view = await createPollFlow(deps).getToday('u1');
      assert.equal(state.polls[0].optionA, '그렇다');
      assert.equal(state.polls[0].optionB, '아니다');
      assert.deepEqual(view.options, [
        { key: 'a', text: '그렇다' },
        { key: 'b', text: '아니다' },
      ]);
    }
  });

  it('이미 저장된 기존 행은 그대로 읽는다 (마이그레이션 없음)', async () => {
    const { state, deps } = makeDeps();
    state.polls.push({ id: 'old', pollDate: '2026-12-14', question: '옛날 질문', optionA: '구내식당', optionB: '외식', source: 'llm' });
    const view = await createPollFlow(deps).getToday('u1');
    assert.equal(view.id, 'old');
    assert.deepEqual(view.options.map((o) => o.text), ['구내식당', '외식']);
    assert.equal(state.generateCalls, 0);
  });
});

describe('예비 질문 (교체본)', () => {
  const EXPECTED_FIRST = '퇴근 직전 받은 업무는 그날 안에 끝내는 편인가요?';
  const EXPECTED_LAST = '팀 분위기를 위해 내 의견을 양보한 적이 있나요?';

  it('24개 모두 validateQuestion 을 통과하고 서로 다르며 선택지 나열 패턴이 없다', () => {
    assert.equal(FALLBACK_POLLS.length, 24);
    assert.equal(FALLBACK_POLLS[0].question, EXPECTED_FIRST);
    assert.equal(FALLBACK_POLLS[23].question, EXPECTED_LAST);
    const seen = new Set<string>();
    for (const p of FALLBACK_POLLS) {
      assert.equal(validateQuestion(p.question), p.question, p.question);
      assert.ok(!/\bvs\b|또는|혹은|아니면/i.test(p.question), p.question);
      assert.ok(p.question.endsWith('?'));
      seen.add(p.question);
    }
    assert.equal(seen.size, 24);
  });

  it('질문은 존댓말 의문형(~가요?, ~나요?)이다', () => {
    for (const p of FALLBACK_POLLS) assert.match(p.question, /(가요|나요)\?$/, p.question);
  });
});

describe('프롬프트 지시', () => {
  const prompt = buildPollSystemPrompt();

  it('새 예시 문장과 존댓말 의문형 통일 지시가 있다', () => {
    assert.ok(prompt.includes('퇴근 직전 받은 업무는 그날 안에 끝내는 편인가요?'));
    assert.ok(prompt.includes('존댓말 의문형으로 통일'));
    assert.ok(!prompt.includes('야근해서라도'));
  });

  it('옳고 그름이 있는 질문 금지와 선호·습관 질문 지시가 있다', () => {
    assert.ok(prompt.includes('더 바람직해 보이는 질문(옳고 그름이 있는 질문)은 만들지 않는다'));
    assert.ok(prompt.includes('사람마다 답이 갈리는 일상적인 선호와 습관'));
  });

  it('최근 질문 회피가 소재, 문장 구조, 핵심 표현까지 요구하고 주제 안에서 다른 구체 상황을 고르게 한다', () => {
    assert.ok(prompt.includes('소재뿐 아니라 문장 구조와 핵심 표현'));
    assert.ok(prompt.includes('동료와 업무 외 이야기'));
    assert.ok(prompt.includes('퇴근 후 연락'));
    assert.ok(prompt.includes('서로 다른 구체적인 상황 하나를 골라'));
  });

  it('기존 금지 주제와 선택지 나열 금지, 길이·물음표 규칙이 그대로 있다', () => {
    for (const word of ['정치', '종교', '성별', '외모', '특정 회사나 실존 인물', 'A vs B', '8자 이상 60자 이하', '물음표(?)']) {
      assert.ok(prompt.includes(word), word);
    }
  });
});

describe('생성 로그', () => {
  it('checkQuestion 은 사유 코드를 돌려준다', () => {
    const code = (v: unknown) => (checkQuestion(v) as { reject?: string }).reject;
    assert.equal(code(1), 'not_string');
    assert.equal(code('가\n나다라마바사?'), 'control_char');
    assert.equal(code('짧다?'), 'too_short');
    assert.equal(code(`${'가'.repeat(60)}?`), 'too_long');
    assert.equal(code('물음표가 없는 문장입니다'), 'no_question_mark');
    assert.equal(code('팀과 먹을까 vs 혼자 먹을까?'), 'choice_list');
    assert.deepEqual(checkQuestion(' 괜찮은 질문입니다? '), { text: '괜찮은 질문입니다?' });
  });

  async function run(...answers: (string | Error | 'hang')[]) {
    const { client } = clientReturning(...answers);
    let attempts: string[] = [];
    const result = await generatePoll([GOOD.question], () => client, { callTimeoutMs: 20, onAttempts: (a) => (attempts = a) });
    return { result, attempts };
  }

  it('시도별 결과 코드: 형식 거부 사유, 타임아웃, 예외 종류, 성공', async () => {
    const dup = JSON.stringify({ question: GOOD.question });
    const noMark = JSON.stringify({ question: '물음표가 없는 문장입니다' });
    const a = await run(noMark, 'not json', goodJson.replace('점심은', '회의는'));
    assert.deepEqual(a.attempts, ['invalid:no_question_mark', 'invalid:not_json', 'ok']);
    assert.ok(a.result);
    const b = await run('hang', new AppError(502, 'AI_UNAVAILABLE', '비밀 메시지'), dup);
    assert.deepEqual(b.attempts, ['timeout', 'error:AI_UNAVAILABLE', 'invalid:duplicate_recent']);
    assert.equal(b.result, null);
    const c = await run(new Error('내용'));
    assert.deepEqual(c.attempts, ['error:Error', 'error:Error', 'error:Error']);
  });

  it('전체 시간을 다 쓰면 budget_exhausted', async () => {
    const { client } = clientReturning('not json');
    let attempts: string[] = [];
    let t = 0;
    await generatePoll([], () => client, { totalTimeoutMs: 100, now: () => (t += 60), onAttempts: (a) => (attempts = a) });
    assert.equal(attempts.at(-1), 'budget_exhausted');
  });

  it('한 줄 로그에 source, 시도 횟수, 결과 코드가 있고 질문 본문은 없다 (llm)', async () => {
    const secret = '비밀스러운 질문 본문입니다?';
    const { state, deps } = makeDeps({
      generate: async (_r, _d, report) => {
        report?.(['invalid:choice_list', 'ok']);
        return { question: secret };
      },
    });
    await createPollFlow(deps).getToday('u1');
    assert.equal(state.infos.length, 1);
    assert.equal(state.warns.length, 0);
    assert.equal(state.infos[0], '[poll] date=2026-12-14 source=llm attempts=2 results=invalid:choice_list,ok');
    assert.ok(!state.infos[0].includes(secret));
  });

  it('fallback 로그: source=fallback, 시도별 결과, 질문 본문 없음', async () => {
    const { state, deps } = makeDeps({
      generate: async (_r, _d, report) => {
        report?.(['timeout', 'error:AI_UNAVAILABLE', 'invalid:no_question_mark']);
        return null;
      },
    });
    const view = await createPollFlow(deps).getToday('u1');
    assert.equal(state.warns.length, 1);
    assert.equal(state.warns[0], '[poll] date=2026-12-14 source=fallback attempts=3 results=timeout,error:AI_UNAVAILABLE,invalid:no_question_mark');
    for (const line of [...state.warns, ...state.infos]) assert.ok(!line.includes(view.question));
    assert.ok(!state.warns[0].includes('?'));
  });

  it('시도 기록이 없는 생성기는 results=- 로 남는다', async () => {
    const { state, deps } = makeDeps({ generate: async () => null });
    await createPollFlow(deps).getToday('u1');
    assert.equal(state.warns[0], '[poll] date=2026-12-14 source=fallback attempts=0 results=-');
  });
});

describe('예비 질문', () => {
  it('24개이고 모두 O/X 질문 규칙(8~60자, 물음표, 제어문자·선택지 나열 없음)을 지키며 서로 다르다', () => {
    assert.equal(FALLBACK_POLLS.length, 24);
    const questions = new Set<string>();
    for (const p of FALLBACK_POLLS) {
      assert.equal(validateQuestion(p.question), p.question, p.question);
      assert.ok(parsePoll(JSON.stringify(p)), p.question);
      questions.add(p.question);
    }
    assert.equal(questions.size, FALLBACK_POLLS.length);
  });

  it('최근 14일에 쓴 것은 피해서 고른다 (같은 날짜는 같은 결과)', () => {
    const date = '2026-12-14';
    const first = pickFallback(date, []);
    assert.deepEqual(pickFallback(date, []), first);
    const second = pickFallback(date, [first.question]);
    assert.notEqual(second.question, first.question);
  });

  it('최근 14개를 모두 쓴 상태에서도 그 14개를 피한다', () => {
    for (let d = 0; d < FALLBACK_POLLS.length; d += 1) {
      const date = addDays('2026-12-01', d);
      const recent = Array.from({ length: 14 }, (_, i) => pickFallback(addDays(date, -(i + 1)), []).question);
      const picked = pickFallback(date, recent);
      assert.ok(!recent.includes(picked.question), date);
    }
  });

  it('fallback 으로 연속된 날을 채워도 14일 안에 중복이 없다', async () => {
    const { state, deps } = makeDeps({ generate: async () => null });
    const flow = createPollFlow(deps);
    const seen: string[] = [];
    for (let d = 0; d < 40; d += 1) {
      state.nowIso = `${addDays('2026-12-14', d)}T03:00:00Z`;
      seen.push((await flow.getToday('u1')).question);
      const recent = seen.slice(-15, -1);
      assert.ok(!recent.includes(seen[seen.length - 1]), `day ${d}`);
    }
  });
});

describe('결과 계산', () => {
  it('percent: 0표, 1:0, 1:2, 합계 100', () => {
    assert.deepEqual(percentages({ a: 0, b: 0 }), { a: 0, b: 0 });
    assert.deepEqual(percentages({ a: 1, b: 0 }), { a: 100, b: 0 });
    assert.deepEqual(percentages({ a: 1, b: 2 }), { a: 33, b: 67 });
    assert.deepEqual(percentages({ a: 2, b: 1 }), { a: 67, b: 33 });
    assert.deepEqual(percentages({ a: 1, b: 1 }), { a: 50, b: 50 });
    for (let a = 0; a < 30; a += 1) for (let b = 0; b < 30; b += 1) {
      if (a + b === 0) continue;
      const p = percentages({ a, b });
      assert.equal(p.a + p.b, 100);
    }
  });

  it('투표 전에는 results 가 null 이고 totalVotes 는 항상 있다', () => {
    const poll: PollRecord = { id: 'p', pollDate: '2026-12-14', question: 'q', optionA: 'A', optionB: 'B', source: 'llm' };
    const none = buildPollView(poll, null, { a: 3, b: 1 });
    assert.equal(none.results, null);
    assert.equal(none.totalVotes, 4);
    assert.deepEqual(none.options, [{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }]);
    const voted = buildPollView(poll, 'a', { a: 3, b: 1 });
    assert.deepEqual(voted.results, { a: { count: 3, percent: 75 }, b: { count: 1, percent: 25 } });
    assert.equal(voted.myChoice, 'a');
  });
});

describe('투표', () => {
  it('투표 전 GET 은 results null, 투표 후에는 포함', async () => {
    const { deps } = makeDeps();
    const flow = createPollFlow(deps);
    const before = await flow.getToday('u1');
    assert.equal(before.myChoice, null);
    assert.equal(before.results, null);
    assert.equal(before.totalVotes, 0);
    assert.deepEqual(Object.keys(before).sort(), ['date', 'id', 'myChoice', 'options', 'question', 'results', 'totalVotes']);

    const after = await flow.vote('u1', 'a');
    assert.equal(after.myChoice, 'a');
    assert.deepEqual(after.results, { a: { count: 1, percent: 100 }, b: { count: 0, percent: 0 } });
    assert.deepEqual((await flow.getToday('u1')).results, after.results);
  });

  it('다른 사용자가 투표해도 내가 투표하기 전에는 결과가 보이지 않는다', async () => {
    const { deps } = makeDeps();
    const flow = createPollFlow(deps);
    await flow.vote('u1', 'a');
    const other = await flow.getToday('u2');
    assert.equal(other.results, null);
    assert.equal(other.totalVotes, 1);
    assert.equal(other.myChoice, null);
  });

  it('투표 변경 시 카운트가 a 에서 b 로 이동한다', async () => {
    const { deps } = makeDeps();
    const flow = createPollFlow(deps);
    await flow.vote('u1', 'a');
    await flow.vote('u2', 'a');
    const moved = await flow.vote('u1', 'b');
    assert.equal(moved.myChoice, 'b');
    assert.deepEqual(moved.results, { a: { count: 1, percent: 50 }, b: { count: 1, percent: 50 } });
    assert.equal(moved.totalVotes, 2);
  });

  it('같은 값으로 다시 투표해도 결과가 같고 쓰기를 하지 않는다 (멱등)', async () => {
    const { deps } = makeDeps();
    let writes = 0;
    const upsert = deps.upsertVote;
    deps.upsertVote = async (...args) => {
      writes += 1;
      await upsert(...args);
    };
    const flow = createPollFlow(deps);
    const first = await flow.vote('u1', 'b');
    const second = await flow.vote('u1', 'b');
    assert.deepEqual(second, first);
    assert.equal(writes, 1);
  });

  it('질문이 없는 상태에서 PUT 하면 먼저 생성한 뒤 투표한다', async () => {
    const { state, deps } = makeDeps();
    const view = await createPollFlow(deps).vote('u1', 'a');
    assert.equal(state.polls.length, 1);
    assert.equal(view.results?.a.count, 1);
  });

  it('응답에 다른 사용자 정보가 없다', async () => {
    const { deps } = makeDeps();
    const flow = createPollFlow(deps);
    await flow.vote('someone-else-id', 'a');
    const json = JSON.stringify(await flow.vote('u1', 'b'));
    assert.ok(!json.includes('someone-else-id'));
    assert.ok(!json.includes('"u1"'));
  });
});

describe('validateVote', () => {
  const rejects = (body: unknown) =>
    assert.throws(
      () => validateVote(body),
      (err) => err instanceof AppError && err.status === 400 && err.code === 'VALIDATION_ERROR',
    );

  it("'a' 와 'b' 는 통과", () => {
    assert.equal(validateVote({ choice: 'a' }), 'a');
    assert.equal(validateVote({ choice: 'b' }), 'b');
  });

  it('잘못된 값은 400', () => {
    for (const choice of ['c', 'A', '', ' a', 1, null, true, ['a'], { a: 1 }, undefined]) rejects({ choice });
  });

  it('추가 필드와 본문 형식 오류는 400', () => {
    rejects({ choice: 'a', extra: 1 });
    rejects({ choice: 'a', pollId: 'x' });
    rejects({});
    rejects(undefined);
    rejects(null);
    rejects('a');
    rejects(['a']);
  });
});
