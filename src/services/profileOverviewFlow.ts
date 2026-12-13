// 프로필 요약 흐름. DB 접근은 deps 로 주입받아 목으로 테스트할 수 있다. (supabase 를 직접 import 하지 않는다)
import type { Stats } from './statsService.js';
import { buildWeekRecords, weekDates } from './profileOverviewView.js';
import type { WeekRecord } from './profileOverviewView.js';

export interface ProfileOverviewDeps {
  // 기존 통계(xp, 직급, 연속 기록). user_stats 행이 없으면 xp 0, streak 0 으로 돌려준다.
  getStats(userId: string, now: Date): Promise<Stats>;
  countCompletedMissions(userId: string): Promise<number>;
  // 기간 안의 일기 날짜 (캘린더와 같은 조회)
  listDiaryDates(userId: string, from: string, to: string): Promise<string[]>;
  // 내 댓글 중 채택된 수 (community_my_summary 의 acceptedCount)
  countAcceptedAnswers(userId: string): Promise<number>;
  now(): Date;
}

export interface ProfileOverview {
  level: number;
  title: string;
  xp: number;
  // 현재 직급 시작 경험치 / 다음 직급에 필요한 경험치 (최고 직급이면 null)
  currentLevelXp: number;
  nextLevelXp: number | null;
  // 다음 직급까지 진행률 0~100 (최고 직급이면 100)
  progress: number;
  streak: number;
  completedMissionCount: number;
  acceptedAnswerCount: number;
  weekRecords: WeekRecord[];
}

// 네 가지 조회를 한꺼번에 보낸다. (직렬로 기다리지 않는다)
export async function getOverview(userId: string, deps: ProfileOverviewDeps): Promise<ProfileOverview> {
  const now = deps.now();
  const week = weekDates(now);
  const [stats, completedMissionCount, diaryDates, acceptedAnswerCount] = await Promise.all([
    deps.getStats(userId, now),
    deps.countCompletedMissions(userId),
    deps.listDiaryDates(userId, week[0], week[6]),
    deps.countAcceptedAnswers(userId),
  ]);
  return {
    level: stats.level,
    title: stats.title,
    xp: stats.xp,
    currentLevelXp: stats.currentLevelXp,
    nextLevelXp: stats.nextLevelXp,
    progress: stats.progress,
    streak: stats.streak,
    completedMissionCount,
    acceptedAnswerCount,
    weekRecords: buildWeekRecords(now, diaryDates),
  };
}
