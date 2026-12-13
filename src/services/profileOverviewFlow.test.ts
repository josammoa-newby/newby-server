import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDbUnavailable } from '../lib/dbError.js';
import { getOverview } from './profileOverviewFlow.js';
import type { ProfileOverviewDeps } from './profileOverviewFlow.js';
import { buildWeekRecords, weekDates } from './profileOverviewView.js';
import { levelFor, visibleStreak } from './progress.js';
import type { Stats } from './statsService.js';

// 2026-12-16 은 수요일(KST). UTC 로는 같은 날 03:00.
const WED = new Date('2026-12-16T03:00:00Z');

function statsOf(xp: number, streak = 0, last: string | null = null, now = WED): Stats {
  return { xp, ...levelFor(xp), streak: visibleStreak({ streak, last_active_date: last }, now), lastActiveDate: last };
}

function makeDeps(over: Partial<ProfileOverviewDeps> = {}) {
  const calls = { stats: 0, missions: 0, dates: [] as [string, string][], accepted: 0 };
  const deps: ProfileOverviewDeps = {
    async getStats(_u, now) {
      calls.stats += 1;
      return statsOf(0, 0, null, now);
    },
    async countCompletedMissions() {
      calls.missions += 1;
      return 0;
    },
    async listDiaryDates(_u, from, to) {
      calls.dates.push([from, to]);
      return [];
    },
    async countAcceptedAnswers() {
      calls.accepted += 1;
      return 0;
    },
    now: () => WED,
    ...over,
  };
  return { deps, calls };
}

describe('이번 주 계산 (월요일 시작, 한국 시간)', () => {
  it('수요일이면 그 주 월~일 7일', () => {
    assert.deepEqual(weekDates(WED), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  });

  it('월요일은 주의 첫날, 일요일은 마지막 날', () => {
    const mon = weekDates(new Date('2026-12-13T15:00:00Z')); // KST 12-14 월 00:00
    assert.equal(mon[0], '2026-12-14');
    assert.equal(mon[6], '2026-12-20');
    const sun = weekDates(new Date('2026-12-20T14:59:59Z')); // KST 12-20 일 23:59:59
    assert.equal(sun[0], '2026-12-14');
    assert.equal(sun[6], '2026-12-20');
    const nextMon = weekDates(new Date('2026-12-20T15:00:00Z')); // KST 12-21 월 00:00 → 새 주
    assert.equal(nextMon[0], '2026-12-21');
  });

  it('UTC 로는 전날이어도 한국 날짜로 계산한다', () => {
    // UTC 일요일 20:00 = KST 월요일 05:00
    assert.equal(weekDates(new Date('2026-12-13T20:00:00Z'))[0], '2026-12-14');
  });

  it('달과 해가 바뀌는 주도 맞다', () => {
    assert.deepEqual(weekDates(new Date('2026-12-31T03:00:00Z')), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  });

  it('일기가 있는 날만 hasDiary, 오늘 이후는 일기가 있어도 false', () => {
    const records = buildWeekRecords(WED, ['2026-12-14', '2026-12-16', '2026-12-17', '2026-12-20']);
    assert.deepEqual(records.map((r) => r.hasDiary), [true, false, true, false, false, false, false]);
    assert.deepEqual(records[0], { date: '2026-12-14', hasDiary: true });
  });
});

describe('프로필 요약', () => {
  it('user_stats 가 없는 사용자는 xp 0, streak 0, 신입이다', async () => {
    const { deps } = makeDeps();
    const o = await getOverview('u1', deps);
    assert.equal(o.xp, 0);
    assert.equal(o.streak, 0);
    assert.equal(o.level, 1);
    assert.equal(o.title, '신입');
    assert.equal(o.currentLevelXp, 0);
    assert.equal(o.nextLevelXp, 50);
    assert.equal(o.completedMissionCount, 0);
    assert.equal(o.acceptedAnswerCount, 0);
    assert.equal(o.weekRecords.length, 7);
    assert.ok(o.weekRecords.every((r) => r.hasDiary === false));
  });

  it('레벨 경계: 49xp 는 1, 50xp 는 2, 1200xp 는 최고 직급(next null)', async () => {
    for (const [xp, level, next] of [[49, 1, 50], [50, 2, 150], [149, 2, 150], [150, 3, 300], [1199, 6, 1200], [1200, 7, null], [5000, 7, null]] as const) {
      const { deps } = makeDeps({ getStats: async (_u, now) => statsOf(xp, 0, null, now) });
      const o = await getOverview('u1', deps);
      assert.equal(o.level, level, `xp ${xp}`);
      assert.equal(o.nextLevelXp, next, `xp ${xp}`);
    }
    const { deps } = makeDeps({ getStats: async (_u, now) => statsOf(1200, 0, null, now) });
    const top = await getOverview('u1', deps);
    assert.equal(top.progress, 100);
    assert.equal(top.currentLevelXp, 1200);
  });

  it('연속 기록은 기존 계산(visibleStreak)을 그대로 쓴다: 어제까지 이어졌으면 유지, 끊겼으면 0', async () => {
    const kept = makeDeps({ getStats: async (_u, now) => statsOf(100, 4, '2026-12-15', now) });
    assert.equal((await getOverview('u1', kept.deps)).streak, 4);
    const broken = makeDeps({ getStats: async (_u, now) => statsOf(100, 4, '2026-12-10', now) });
    assert.equal((await getOverview('u1', broken.deps)).streak, 0);
  });

  it('미션, 채택 수와 이번 주 일기를 합친다. 일기는 주의 월~일 범위로 한 번만 조회한다', async () => {
    const { deps, calls } = makeDeps({
      countCompletedMissions: async () => 12,
      countAcceptedAnswers: async () => 3,
      listDiaryDates: async (_u, from, to) => {
        calls.dates.push([from, to]);
        return ['2026-12-14', '2026-12-16'];
      },
    });
    const o = await getOverview('u1', deps);
    assert.equal(o.completedMissionCount, 12);
    assert.equal(o.acceptedAnswerCount, 3);
    assert.deepEqual(calls.dates, [['2026-12-14', '2026-12-20']]);
    assert.deepEqual(o.weekRecords.map((r) => r.hasDiary), [true, false, true, false, false, false, false]);
  });

  it('각 조회는 한 번씩만 한다 (같은 계산을 중복하지 않는다)', async () => {
    const { deps, calls } = makeDeps();
    await getOverview('u1', deps);
    assert.deepEqual({ stats: calls.stats, missions: calls.missions, dates: calls.dates.length, accepted: calls.accepted }, { stats: 1, missions: 1, dates: 1, accepted: 1 });
  });

  it('응답 필드가 정해진 모양이고 내부 값(username, email)이 없다', async () => {
    const { deps } = makeDeps();
    const o = await getOverview('u1', deps);
    assert.deepEqual(Object.keys(o).sort(), [
      'acceptedAnswerCount', 'completedMissionCount', 'currentLevelXp', 'level', 'nextLevelXp', 'progress', 'streak', 'title', 'weekRecords', 'xp',
    ]);
  });

  it('DB 장애는 그대로 올라가 DB_UNAVAILABLE 로 분류된다', async () => {
    const outage = Object.assign(new Error('fetch failed'), { name: 'TypeError' });
    const { deps } = makeDeps({
      async countCompletedMissions() {
        throw outage;
      },
    });
    await assert.rejects(getOverview('u1', deps), (e) => e === outage && isDbUnavailable(e));
  });
});
