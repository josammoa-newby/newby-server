// 일기 생성/수정/삭제 흐름. DB 접근은 deps 로 주입받아 목으로 테스트할 수 있다. (supabase 를 직접 import 하지 않는다)
// 경험치 규칙(오늘만 지급, 하루 1회, 받은 만큼 회수)은 Postgres 함수가 한 트랜잭션으로 처리한다. (supabase/007_diary_xp_functions.sql)
import { AppError } from '../lib/AppError.js';
import type {
  CreateDiaryResult,
  DeleteDiaryResult,
  DiaryColumns,
  DiaryRow,
  MoveDiaryResult,
  NewDiary,
} from '../repositories/diaryRepository.js';
import { buildPatchColumns } from './diaryAnalysis.js';
import type { DiaryCreateInput, DiaryPatchInput } from './diaryValidation.js';
import type { AwardResult } from './statsService.js';
import { toAward } from './statsView.js';

export interface DiaryFlowDeps {
  createWithXp(diary: NewDiary): Promise<CreateDiaryResult>;
  deleteWithXp(userId: string, id: string): Promise<DeleteDiaryResult>;
  moveDateWithXp(userId: string, id: string, columns: DiaryColumns): Promise<MoveDiaryResult | null>;
  findOwned(userId: string, id: string): Promise<DiaryRow | null>;
  updateOwned(userId: string, id: string, columns: DiaryColumns): Promise<DiaryRow | null>;
  now(): Date;
}

const notFound = () => new AppError(404, 'DIARY_NOT_FOUND', '일기를 찾을 수 없습니다.');

export async function createDiary(
  userId: string,
  input: DiaryCreateInput,
  deps: DiaryFlowDeps,
): Promise<{ row: DiaryRow; reward: AwardResult | null }> {
  const result = await deps.createWithXp({ userId, ...input });
  return { row: result.diary, reward: result.awarded ? toAward(result, deps.now()) : null };
}

export async function updateDiary(
  userId: string,
  id: string,
  patch: DiaryPatchInput,
  deps: DiaryFlowDeps,
): Promise<DiaryRow> {
  const current = await deps.findOwned(userId, id);
  if (!current) throw notFound();
  // content 또는 mood 가 실제로 바뀌면 분석을 비워서 오래된 분석이 남지 않게 한다.
  const columns = buildPatchColumns(current, patch);
  // 날짜가 실제로 바뀔 때만 경험치를 다루는 함수를 쓴다. 나머지 수정은 기존 그대로다.
  if (patch.date !== undefined && patch.date !== current.date) {
    const moved = await deps.moveDateWithXp(userId, id, columns);
    if (!moved) throw notFound();
    return moved.diary;
  }
  const row = await deps.updateOwned(userId, id, columns);
  if (!row) throw notFound();
  return row;
}

export async function removeDiary(userId: string, id: string, deps: DiaryFlowDeps): Promise<void> {
  const result = await deps.deleteWithXp(userId, id);
  if (!result.deleted) throw notFound();
}
