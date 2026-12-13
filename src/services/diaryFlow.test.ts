import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { isDbUnavailable } from '../lib/dbError.js';
import type { DiaryColumns, DiaryRow, NewDiary } from '../repositories/diaryRepository.js';
import { createDiary, removeDiary, updateDiary } from './diaryFlow.js';
import type { DiaryFlowDeps } from './diaryFlow.js';
import { kstDate } from './progress.js';

// supabase/007_diary_xp_functions.sql 과 같은 규칙을 메모리에서 흉내 내는 가짜 DB.
// 이 테스트는 서버 흐름(어떤 함수를 부르는지, 결과를 reward 로 바꾸는지)과 규칙의 기대값을 고정한다.
// SQL 함수 자체를 검증하지는 않는다. (SQL 은 docs 의 수동 확인 목록으로 확인)
// 새 일기 지급량. supabase/008 의 diary_xp_reward() 와 같다. (이미 10 으로 기록된 옛 일기는 그 값만큼 회수된다)
const AWARD = 20;

interface Stored extends DiaryRow {
  userId: string;
  xp: number;
}

function makeDb(initial: { xp?: number; streak?: number; last?: string | null } = {}) {
  const state = {
    now: new Date('2026-10-24T03:00:00Z'), // KST 2026-10-24 12:00
    xp: initial.xp ?? 0,
    streak: initial.streak ?? 0,
    last: initial.last ?? null,
    diaries: [] as Stored[],
    seq: 0,
    calls: [] as string[],
  };
  const today = () => kstDate(state.now);
  const snap = (before: number) => ({ xp_before: before, xp_after: state.xp, streak: state.streak, last_active_date: state.last });
  const grant = () => {
    const t = today();
    state.streak = state.last === t ? Math.max(state.streak, 1) : state.last === kstDate(state.now, -1) ? state.streak + 1 : 1;
    state.last = t;
    state.xp += AWARD;
  };
  const awardedOn = (userId: string, date: string) => state.diaries.some((d) => d.userId === userId && d.date === date && d.xp > 0);
  const strip = (d: Stored): DiaryRow => {
    const { userId: _u, xp: _x, ...row } = d;
    return row;
  };

  const deps: DiaryFlowDeps = {
    async createWithXp(diary: NewDiary) {
      state.calls.push('create');
      const before = state.xp;
      const award = diary.date === today() && !awardedOn(diary.userId, diary.date);
      const row: Stored = {
        id: `d${++state.seq}`, userId: diary.userId, date: diary.date, title: diary.title, content: diary.content, mood: diary.mood,
        source: diary.source, message_id: diary.messageId, created_at: 'c', updated_at: 'u', analysis: null, analyzed_at: null,
        xp: award ? AWARD : 0,
      };
      state.diaries.push(row);
      if (award) grant();
      return { diary: strip(row), awarded: award, ...snap(before) };
    },
    async deleteWithXp(userId, id) {
      state.calls.push('delete');
      const before = state.xp;
      const i = state.diaries.findIndex((d) => d.id === id && d.userId === userId);
      if (i < 0) return { deleted: false, revoked: 0, ...snap(before) };
      const [gone] = state.diaries.splice(i, 1);
      state.xp = Math.max(0, state.xp - gone.xp);
      return { deleted: true, revoked: before - state.xp, ...snap(before) };
    },
    async moveDateWithXp(userId, id, columns: DiaryColumns) {
      state.calls.push('move');
      const before = state.xp;
      const d = state.diaries.find((x) => x.id === id && x.userId === userId);
      if (!d) return null;
      const newDate = columns.date ?? d.date;
      let revoked = 0;
      let awarded = false;
      if (newDate !== d.date) {
        if (d.xp > 0) {
          revoked = d.xp;
          state.xp = Math.max(0, state.xp - d.xp);
        }
        d.xp = 0;
        if (newDate === today() && !awardedOn(userId, newDate)) {
          grant();
          d.xp = AWARD;
          awarded = true;
        }
      }
      d.date = newDate;
      if (columns.title !== undefined) d.title = columns.title;
      if (columns.content !== undefined) d.content = columns.content;
      if (columns.mood !== undefined) d.mood = columns.mood;
      if ('analysis' in columns) d.analysis = null;
      return { diary: strip(d), awarded, revoked, ...snap(before) };
    },
    async findOwned(userId, id) {
      const d = state.diaries.find((x) => x.id === id && x.userId === userId);
      return d ? strip(d) : null;
    },
    async updateOwned(userId, id, columns) {
      state.calls.push('update');
      const d = state.diaries.find((x) => x.id === id && x.userId === userId);
      if (!d) return null;
      Object.assign(d, columns);
      return strip(d);
    },
    now: () => state.now,
  };
  return { state, deps };
}

const input = (date: string, content = '오늘 일기', title: string | null = null) => ({ date, title, content, mood: null, source: 'manual' as const, messageId: null });
const U = 'user-1';
const TODAY = '2026-10-24';

describe('createDiary 지급', () => {
  it('오늘 첫 일기는 +20 reward 를 준다', async () => {
    const { state, deps } = makeDb();
    const { reward } = await createDiary(U, input(TODAY), deps);
    assert.equal(reward?.gainedXp, AWARD);
    assert.equal(reward?.stats.xp, AWARD);
    assert.equal(reward?.stats.streak, 1);
    assert.equal(reward?.stats.lastActiveDate, TODAY);
    assert.equal(reward?.leveledUp, false);
    assert.equal(state.xp, AWARD);
  });

  it('같은 날 두 번째 일기는 reward 가 null 이다', async () => {
    const { state, deps } = makeDb();
    await createDiary(U, input(TODAY), deps);
    const second = await createDiary(U, input(TODAY, '두번째'), deps);
    assert.equal(second.reward, null);
    assert.equal(state.xp, AWARD);
  });

  it('과거와 미래 날짜는 일기만 저장하고 reward, xp, 스트릭을 건드리지 않는다', async () => {
    const { state, deps } = makeDb();
    for (const date of ['2026-10-23', '2026-01-01', '2026-10-25', '2027-01-01']) {
      const { row, reward } = await createDiary(U, input(date), deps);
      assert.equal(row.date, date);
      assert.equal(reward, null, date);
    }
    assert.equal(state.xp, 0);
    assert.equal(state.streak, 0);
    assert.equal(state.last, null);
    assert.equal(state.diaries.length, 4);
  });

  it('과거 날짜를 먼저 써도 오늘 첫 일기는 지급된다', async () => {
    const { deps } = makeDb();
    await createDiary(U, input('2026-10-20'), deps);
    const { reward } = await createDiary(U, input(TODAY), deps);
    assert.equal(reward?.gainedXp, AWARD);
  });

  it('레벨이 오르면 leveledUp 이 true 다 (전/후 xp 로 판단)', async () => {
    const { deps } = makeDb({ xp: 35 });
    const { reward } = await createDiary(U, input(TODAY), deps);
    assert.equal(reward?.stats.xp, 55);
    assert.equal(reward?.stats.title, '사원');
    assert.equal(reward?.leveledUp, true);
  });
});

describe('KST 날짜 경계', () => {
  it('UTC 14:59:59 는 KST 23:59:59 로 그날 일기가 오늘이다', async () => {
    const { state, deps } = makeDb();
    state.now = new Date('2026-10-24T14:59:59Z');
    assert.equal((await createDiary(U, input('2026-10-24'), deps)).reward?.gainedXp, AWARD);
  });

  it('UTC 15:00:00 은 KST 다음 날 00:00:00 이라 전날 날짜는 지급되지 않는다', async () => {
    const { state, deps } = makeDb();
    state.now = new Date('2026-10-24T15:00:00Z');
    assert.equal((await createDiary(U, input('2026-10-24'), deps)).reward, null);
    assert.equal((await createDiary(U, input('2026-10-25'), deps)).reward?.gainedXp, AWARD);
  });

  it('kstDate 경계 값', () => {
    assert.equal(kstDate(new Date('2026-10-24T14:59:59Z')), '2026-10-24');
    assert.equal(kstDate(new Date('2026-10-24T15:00:00Z')), '2026-10-25');
    assert.equal(kstDate(new Date('2026-10-24T00:00:00Z')), '2026-10-24');
  });
});

describe('removeDiary 회수', () => {
  it('지급받은 일기를 지우면 받은 만큼 회수한다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    await removeDiary(U, row.id, deps);
    assert.equal(state.xp, 0);
  });

  it('지급받지 않은 일기를 지우면 회수가 없다', async () => {
    const { state, deps } = makeDb();
    await createDiary(U, input(TODAY), deps);
    const second = await createDiary(U, input(TODAY, '두번째'), deps);
    await removeDiary(U, second.row.id, deps);
    assert.equal(state.xp, AWARD);
    const past = await createDiary(U, input('2026-10-01'), deps);
    await removeDiary(U, past.row.id, deps);
    assert.equal(state.xp, AWARD);
  });

  it('받은 일기를 지우고 같은 날 다시 쓰면 한 번만 받는다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    await removeDiary(U, row.id, deps);
    await createDiary(U, input(TODAY), deps);
    assert.equal(state.xp, AWARD);
  });

  it('0 미만으로 내려가지 않고 스트릭은 되돌리지 않는다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    state.xp = 4; // 20 보다 작아도 0 아래로 내려가지 않는다
    await removeDiary(U, row.id, deps);
    assert.equal(state.xp, 0);
    assert.equal(state.streak, 1);
  });

  it('없는 일기나 남의 일기는 404 DIARY_NOT_FOUND', async () => {
    const { deps } = makeDb();
    const { row } = await createDiary('other', input(TODAY), deps);
    for (const id of ['nope', row.id]) {
      await assert.rejects(
        removeDiary(U, id, deps),
        (e: unknown) => e instanceof AppError && e.status === 404 && e.code === 'DIARY_NOT_FOUND',
      );
    }
  });
});

describe('updateDiary 날짜 변경', () => {
  it('지급받은 일기를 과거로 옮기면 회수하고, 같은 날 다시 쓰면 다시 지급된다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    const moved = await updateDiary(U, row.id, { date: '2026-10-23' }, deps);
    assert.equal(moved.date, '2026-10-23');
    assert.equal(state.xp, 0);
    const again = await createDiary(U, input(TODAY, '다시'), deps);
    assert.equal(again.reward?.gainedXp, AWARD);
    assert.equal(state.xp, AWARD);
  });

  it('날짜를 옮겼다 되돌려도 한 번만 받는다 (반복 지급 방지)', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    await updateDiary(U, row.id, { date: '2026-10-23' }, deps);
    await updateDiary(U, row.id, { date: TODAY }, deps);
    assert.equal(state.xp, AWARD);
    await updateDiary(U, row.id, { date: '2026-10-22' }, deps);
    await createDiary(U, input(TODAY, '새 일기'), deps);
    await updateDiary(U, row.id, { date: TODAY }, deps);
    assert.equal(state.xp, AWARD);
  });

  it('과거 일기를 오늘로 옮기면 그날 지급이 없을 때 지급된다', async () => {
    const { state, deps } = makeDb();
    const past = await createDiary(U, input('2026-10-20'), deps);
    await updateDiary(U, past.row.id, { date: TODAY }, deps);
    assert.equal(state.xp, AWARD);
  });

  it('오늘 이미 받았으면 다른 일기를 오늘로 옮겨도 지급되지 않는다', async () => {
    const { state, deps } = makeDb();
    await createDiary(U, input(TODAY), deps);
    const past = await createDiary(U, input('2026-10-20'), deps);
    await updateDiary(U, past.row.id, { date: TODAY }, deps);
    assert.equal(state.xp, AWARD);
  });

  it('날짜가 바뀌지 않는 수정은 경험치 함수를 부르지 않고 분석 초기화 규칙을 유지한다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    state.calls.length = 0;
    await updateDiary(U, row.id, { content: '바뀐 내용' }, deps);
    await updateDiary(U, row.id, { date: TODAY }, deps);
    assert.deepEqual(state.calls, ['update', 'update']);
    assert.equal(state.xp, AWARD);
  });

  it('날짜가 바뀔 때도 content 가 바뀌면 분석 초기화가 같이 전달된다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY), deps);
    let received: DiaryColumns | undefined;
    const orig = deps.moveDateWithXp;
    deps.moveDateWithXp = async (u, i, c) => ((received = c), orig(u, i, c));
    await updateDiary(U, row.id, { date: '2026-10-23', content: '바뀐 내용' }, deps);
    assert.deepEqual(received, { date: '2026-10-23', content: '바뀐 내용', analysis: null, analyzed_at: null });
    await updateDiary(U, row.id, { date: TODAY }, deps);
    received = undefined;
    await updateDiary(U, row.id, { date: '2026-10-22' }, deps);
    assert.deepEqual(received, { date: '2026-10-22' });
    assert.equal(state.diaries.length, 1);
  });

  it('없는 일기는 404 DIARY_NOT_FOUND', async () => {
    const { deps } = makeDb();
    await assert.rejects(
      updateDiary(U, 'nope', { date: TODAY }, deps),
      (e: unknown) => e instanceof AppError && e.status === 404,
    );
  });
});

describe('RPC 에러', () => {
  const htmlError = { message: '<!DOCTYPE html><html><body>526 Invalid SSL certificate</body></html>', code: '' };

  it('에러를 삼키거나 바꾸지 않고 그대로 올리며 DB_UNAVAILABLE 로 분류된다', async () => {
    const { deps } = makeDb();
    const failing: DiaryFlowDeps = {
      ...deps,
      createWithXp: async () => { throw htmlError; },
      deleteWithXp: async () => { throw htmlError; },
      moveDateWithXp: async () => { throw htmlError; },
    };
    const { row } = await createDiary(U, input(TODAY), deps);
    const calls = [
      () => createDiary(U, input(TODAY), failing),
      () => removeDiary(U, row.id, failing),
      () => updateDiary(U, row.id, { date: '2026-10-01' }, failing),
    ];
    for (const call of calls) {
      await assert.rejects(call(), (e: unknown) => e === htmlError && isDbUnavailable(e));
    }
  });

  it('일반 DB 에러(제약 위반 등)는 분류되지 않는다', async () => {
    const { deps } = makeDb();
    const constraint = { code: '23514', message: 'violates check constraint "diaries_source_check"' };
    const failing: DiaryFlowDeps = { ...deps, createWithXp: async () => { throw constraint; } };
    await assert.rejects(createDiary(U, input(TODAY), failing), (e: unknown) => e === constraint && !isDbUnavailable(e));
  });
});

function legacy(state: ReturnType<typeof makeDb>['state'], date: string, xp: number, id = 'legacy') {
  state.diaries.push({
    id, userId: U, date, title: null, content: '옛 일기', mood: null, source: 'manual', message_id: null,
    created_at: 'c', updated_at: 'u', analysis: null, analyzed_at: null, xp,
  });
}

describe('기존에 10 으로 기록된 일기와 20 으로 기록된 일기의 회수', () => {
  it('10 짜리를 지우면 10 이 회수된다', async () => {
    const { state, deps } = makeDb({ xp: 50 });
    legacy(state, '2026-10-20', 10);
    await removeDiary(U, 'legacy', deps);
    assert.equal(state.xp, 40);
  });

  it('20 짜리를 지우면 20 이 회수된다', async () => {
    const { state, deps } = makeDb({ xp: 50 });
    const { row } = await createDiary(U, input(TODAY), deps);
    assert.equal(state.xp, 70);
    await removeDiary(U, row.id, deps);
    assert.equal(state.xp, 50);
  });

  it('10 짜리의 날짜를 오늘이 아닌 날로 옮기면 10 이 회수되고, 오늘로 옮기면 20 이 새로 지급된다', async () => {
    const { state, deps } = makeDb({ xp: 50 });
    legacy(state, '2026-10-20', 10);
    await updateDiary(U, 'legacy', { date: '2026-10-19' }, deps);
    assert.equal(state.xp, 40);
    await updateDiary(U, 'legacy', { date: TODAY }, deps);
    assert.equal(state.xp, 60);
    assert.equal(state.diaries[0].xp, AWARD);
  });

  it('오늘 10 짜리가 이미 있으면 오늘 새 일기는 지급되지 않는다', async () => {
    const { state, deps } = makeDb({ xp: 50 });
    legacy(state, TODAY, 10);
    assert.equal((await createDiary(U, input(TODAY), deps)).reward, null);
    assert.equal(state.xp, 50);
  });
});

describe('title', () => {
  it('생성할 때 title 이 저장되고 없으면 null 이다', async () => {
    const { deps } = makeDb();
    assert.equal((await createDiary(U, input(TODAY, '내용', '첫 출근'), deps)).row.title, '첫 출근');
    assert.equal((await createDiary(U, input(TODAY, '내용'), deps)).row.title, null);
  });

  it('title 만 바꾸면 경험치 함수를 부르지 않고 분석을 초기화하지 않는다', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY, '내용', '이전 제목'), deps);
    const stored = state.diaries[0];
    stored.analysis = { summary: 'x' };
    stored.analyzed_at = '2026-10-24T00:00:00Z';
    state.calls.length = 0;
    const updated = await updateDiary(U, row.id, { title: '새 제목' }, deps);
    assert.equal(updated.title, '새 제목');
    assert.deepEqual(updated.analysis, { summary: 'x' });
    assert.deepEqual(state.calls, ['update']);
  });

  it('title 을 null 로 비울 수 있다', async () => {
    const { deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY, '내용', '제목'), deps);
    assert.equal((await updateDiary(U, row.id, { title: null }, deps)).title, null);
  });

  it('content 가 바뀌면 분석은 기존 규칙대로 초기화된다 (title 이 같이 바뀌어도)', async () => {
    const { state, deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY, '내용', '제목'), deps);
    state.diaries[0].analysis = { summary: 'x' };
    state.diaries[0].analyzed_at = '2026-10-24T00:00:00Z';
    const updated = await updateDiary(U, row.id, { title: '다른 제목', content: '바뀐 내용' }, deps);
    assert.equal(updated.analysis, null);
  });

  it('날짜가 바뀔 때 title 이 move 함수로 같이 전달된다', async () => {
    const { deps } = makeDb();
    const { row } = await createDiary(U, input(TODAY, '내용', '제목'), deps);
    let received: DiaryColumns | undefined;
    const orig = deps.moveDateWithXp;
    deps.moveDateWithXp = async (u, i, c) => ((received = c), orig(u, i, c));
    const moved = await updateDiary(U, row.id, { date: '2026-10-23', title: null }, deps);
    assert.deepEqual(received, { date: '2026-10-23', title: null });
    assert.equal(moved.title, null);
  });
});
