import { generatePoll, pickTopicSeed } from '../ai/dailyPoll.js';
import { getOpenAiClient } from '../ai/openai.js';
import * as repo from '../repositories/pollRepository.js';
import { createPollFlow } from './pollFlow.js';
import type { PollChoice } from './pollView.js';

// 실제 DB 와 OpenAI 를 연결한다. 흐름은 pollFlow.ts (목으로 테스트). 기존 클라이언트와 모델 설정을 그대로 쓴다.
const flow = createPollFlow({
  findByDate: repo.findByDate,
  listRecentQuestions: repo.listRecentQuestions,
  insertIfAbsent: repo.insertIfAbsent,
  generate: (recent, date, report) =>
    generatePoll(recent, getOpenAiClient, { topic: pickTopicSeed(date), onAttempts: report }),
  findVote: repo.findVote,
  upsertVote: repo.upsertVote,
  countVotes: repo.countVotes,
  now: () => new Date(),
  info: (message) => console.log(message),
  warn: (message) => console.warn(message),
});

export const getToday = (userId: string) => flow.getToday(userId);
export const vote = (userId: string, choice: PollChoice) => flow.vote(userId, choice);
