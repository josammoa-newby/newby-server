import { AppError } from '../lib/AppError.js';
import * as diaryRepository from '../repositories/diaryRepository.js';
import type { DiaryRow } from '../repositories/diaryRepository.js';
import { toAnalysis } from './diaryAnalysis.js';
import type { DiaryAnalysis } from './diaryAnalysis.js';
import type { DiaryCreateInput, DiaryListQuery, DiaryPatchInput } from './diaryValidation.js';
import * as diaryFlow from './diaryFlow.js';
import type { DiaryFlowDeps } from './diaryFlow.js';
import type { AwardResult } from './statsService.js';

export interface Diary {
  id: string;
  date: string;
  content: string;
  mood: string | null;
  source: 'manual' | 'ai_message';
  messageId: string | null;
  createdAt: string;
  updatedAt: string;
  // AI 분석. 아직 분석하지 않았거나 content/mood 가 수정돼 비워졌으면 null
  analysis: DiaryAnalysis | null;
}

export function toDiary(row: DiaryRow): Diary {
  return {
    id: row.id,
    date: row.date,
    content: row.content,
    mood: row.mood,
    source: row.source,
    messageId: row.message_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    analysis: toAnalysis(row.analysis, row.analyzed_at),
  };
}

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
