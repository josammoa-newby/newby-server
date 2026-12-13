// 회원 탈퇴 흐름. DB/인증 접근은 deps 로 주입받아 목으로 테스트할 수 있다.
import { AppError } from '../lib/AppError.js';

// 비밀번호 확인을 무차별로 시도하지 못하게 사용자당 분당 5회 (기존 rateLimit 방식)
export const DELETE_RATE_LIMIT = { windowMs: 60_000, max: 5 } as const;

export const INVALID_CREDENTIALS_MESSAGE = '아이디 또는 비밀번호가 올바르지 않아요';

export interface AccountDeps {
  // 현재 사용자의 로그인 이메일. 프로필이 없으면 null
  findLoginEmail(userId: string): Promise<string | null>;
  // 이메일과 비밀번호가 맞는지. 틀리면 false, 그 밖의 오류(네트워크 등)는 그대로 던진다.
  verifyPassword(email: string, password: string): Promise<boolean>;
  // auth user 를 삭제한다. profiles 와 모든 사용자 데이터는 외래 키 cascade 로 함께 지워진다.
  deleteAuthUser(userId: string): Promise<void>;
}

// 비밀번호가 틀린 경우와 프로필이 없는 경우를 같은 응답(401 INVALID_CREDENTIALS)으로 처리해서
// 어느 쪽 오류인지 구분되는 정보를 내리지 않는다. 삭제는 비밀번호 확인이 끝난 뒤에만 한다.
export async function deleteAccount(
  userId: string,
  password: string,
  deps: AccountDeps,
): Promise<{ deleted: true }> {
  const email = await deps.findLoginEmail(userId);
  if (!email || !(await deps.verifyPassword(email, password))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
  }
  await deps.deleteAuthUser(userId);
  return { deleted: true };
}
