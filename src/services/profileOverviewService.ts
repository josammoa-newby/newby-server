import * as diaryRepository from '../repositories/diaryRepository.js';
import * as extrasRepository from '../repositories/communityExtrasRepository.js';
import * as overviewRepository from '../repositories/profileOverviewRepository.js';
import * as flow from './profileOverviewFlow.js';
import type { ProfileOverviewDeps } from './profileOverviewFlow.js';
import * as statsService from './statsService.js';

// 실제 DB 를 연결한다. 흐름은 profileOverviewFlow.ts (목으로 테스트). userId 는 인증된 req.user.id 만 받는다.
const deps: ProfileOverviewDeps = {
  getStats: statsService.getStats,
  countCompletedMissions: overviewRepository.countCompletedMissions,
  listDiaryDates: diaryRepository.listDatesInRange,
  countAcceptedAnswers: async (userId) => (await extrasRepository.mySummary(userId)).acceptedCount,
  now: () => new Date(),
};

export const getOverview = (userId: string) => flow.getOverview(userId, deps);
