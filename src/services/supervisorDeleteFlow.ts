import { AppError } from '../lib/AppError.js';
import { isUuid } from './supervisorValidation.js';

export interface SupervisorDeleteDeps {
  deleteOwned(userId: string, id: string): Promise<{ wasDefault: boolean } | null>;
  promoteLatest(userId: string): Promise<boolean>;
}

// 남의 상사, 없는 id, 이미 지운 id, 잘못된 형식은 모두 같은 404 (기존 상사 라우트와 동일, 존재 여부를 알리지 않는다)
const notFound = () => new AppError(404, 'SUPERVISOR_NOT_FOUND', '상사 정보를 찾을 수 없어요');

// 상사를 지운다. 지운 상사가 기본 상사였다면 남은 상사 중 가장 최근 상사를 새 기본으로 올린다.
// 지운 뒤에 올리므로(기본은 사용자당 1명이라 먼저 올릴 수 없다) 승격이 실패해도 삭제는 이미 끝났고,
// 이때는 기본 상사가 없는 채로 남을 수 있다. 오류를 기록하고 삭제 결과는 그대로 돌려준다.
export async function removeSupervisor(deps: SupervisorDeleteDeps, userId: string, id: string): Promise<{ id: string }> {
  if (!isUuid(id)) throw notFound();
  const deleted = await deps.deleteOwned(userId, id);
  if (!deleted) throw notFound();

  if (deleted.wasDefault) {
    try {
      await deps.promoteLatest(userId);
    } catch (err) {
      console.error('[supervisor] 기본 상사 승격 실패', err);
    }
  }
  return { id };
}
