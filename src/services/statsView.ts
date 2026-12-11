// 경험치 응답 모양 변환. DB 를 쓰지 않는 순수 함수만 둔다. (테스트하기 쉽게)
import type { StatsRow } from '../repositories/statsRepository.js';
import { levelFor, visibleStreak } from './progress.js';
import type { AwardResult, Stats } from './statsService.js';

export function toStats(row: StatsRow, now: Date): Stats {
  return {
    xp: row.xp,
    ...levelFor(row.xp),
    streak: visibleStreak(row, now),
    lastActiveDate: row.last_active_date,
  };
}

// 일기 함수가 돌려준 경험치 전/후로 reward 를 만든다. 레벨은 xp 로 계산하고, leveledUp 은 전/후 xp 로 판단한다.
export function toAward(
  snapshot: { xp_before: number; xp_after: number; streak: number; last_active_date: string | null },
  now: Date,
): AwardResult {
  const stats = toStats(
    { xp: snapshot.xp_after, level: levelFor(snapshot.xp_after).level, streak: snapshot.streak, last_active_date: snapshot.last_active_date },
    now,
  );
  return {
    stats,
    gainedXp: snapshot.xp_after - snapshot.xp_before,
    leveledUp: levelFor(snapshot.xp_after).level > levelFor(snapshot.xp_before).level,
  };
}
