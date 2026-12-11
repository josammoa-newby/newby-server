import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextStreak } from './progress.js';

// supabase/007_diary_xp_functions.sql 의 스트릭 CASE 와 같은 규칙을 표로 고정한다.
// SQL: last_active_date = 오늘 -> greatest(streak, 1) / = 어제 -> streak + 1 / 그 외(null 포함) -> 1
// SQL 을 바꾸면 이 표도 같이 바꿔야 한다.
const now = new Date('2026-10-24T03:00:00Z'); // KST 2026-10-24

const cases: { name: string; streak: number; last: string | null; expected: number }[] = [
  { name: '첫 지급 (기록 없음)', streak: 0, last: null, expected: 1 },
  { name: '같은 날 두 번째 지급', streak: 3, last: '2026-10-24', expected: 3 },
  { name: '같은 날인데 저장된 streak 가 0', streak: 0, last: '2026-10-24', expected: 1 },
  { name: '어제 활동 (연속)', streak: 3, last: '2026-10-23', expected: 4 },
  { name: '하루 건너뜀', streak: 5, last: '2026-10-22', expected: 1 },
  { name: '오래 쉼', streak: 9, last: '2026-01-01', expected: 1 },
  { name: '월 경계 연속', streak: 2, last: '2026-09-30', expected: 1 },
];

describe('스트릭 규칙 (SQL 과 같은 표)', () => {
  for (const c of cases) {
    it(c.name, () => assert.equal(nextStreak({ streak: c.streak, last_active_date: c.last }, now), c.expected));
  }
  it('월 경계 연속 (10/1 에 9/30 활동)', () => {
    const first = new Date('2026-10-01T03:00:00Z');
    assert.equal(nextStreak({ streak: 2, last_active_date: '2026-09-30' }, first), 3);
  });
});
