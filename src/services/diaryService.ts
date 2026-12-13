import { AppError } from '../lib/AppError.js';
import * as diaryRepository from '../repositories/diaryRepository.js';
import { summarizeByDate, toDiary } from './diaryView.js';
import type { CalendarDay, Diary } from './diaryView.js';
import type { DiaryCalendarQuery, DiaryCreateInput, DiaryListQuery, DiaryPatchInput } from './diaryValidation.js';
import * as diaryFlow from './diaryFlow.js';
import type { DiaryFlowDeps } from './diaryFlow.js';
import type { AwardResult } from './statsService.js';

// Diary 와 toDiary 는 diaryView.ts 에 있다. 기존 import 경로를 위해 다시 내보낸다.
export { toDiary } from './diaryView.js';
export type { Diary } from './diaryView.js';

function notFound(): never {
  throw new AppError(404, 'DIARY_NOT_FOUND', '일기를 찾을 수 없습니다.');
}

export interface DiaryCreated extends Diary {
  // 오늘 날짜의 그날 첫 일기(경험치를 아직 못 받은 날)면 경험치 지급 결과, 아니면 null
  reward: AwardResult | null;
}

// 실제 DB 를 연결한다. 규칙 흐름은 diaryFlow.ts (목으로 테스트), 경험치 처리는 Postgres 함수.
const deps: DiaryFlowDeps = {
  createWithXp: diaryRepository.createWithXp,
  deleteWithXp: diaryRepository.deleteWithXp,
  moveDateWithXp: diaryRepository.moveDateWithXp,
  findOwned: diaryRepository.findOwned,
  updateOwned: diaryRepository.updateOwned,
  now: () => new Date(),
};

export async function create(userId: string, input: DiaryCreateInput): Promise<DiaryCreated> {
  const { row, reward } = await diaryFlow.createDiary(userId, input, deps);
  return { ...toDiary(row), reward };
}

// 월 캘린더용 요약. 일기가 있는 날짜와 개수만 돌려준다. (내용과 분석은 포함하지 않는다)
export async function calendar(userId: string, query: DiaryCalendarQuery): Promise<CalendarDay[]> {
  return summarizeByDate(await diaryRepository.listDatesInRange(userId, query.from, query.to));
}

export async function list(userId: string, query: DiaryListQuery): Promise<Diary[]> {
  return (await diaryRepository.listOwned(userId, query)).map(toDiary);
}

export async function get(userId: string, id: string): Promise<Diary> {
  const row = await diaryRepository.findOwned(userId, id);
  if (!row) notFound();
  return toDiary(row);
}

export async function update(userId: string, id: string, patch: DiaryPatchInput): Promise<Diary> {
  return toDiary(await diaryFlow.updateDiary(userId, id, patch, deps));
}

export async function remove(userId: string, id: string): Promise<void> {
  await diaryFlow.removeDiary(userId, id, deps);
}
