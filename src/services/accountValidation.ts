import { AppError } from '../lib/AppError.js';

// DELETE /api/me 본문: { password }
export function validateAccountDelete(body: unknown): { password: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError(400, 'VALIDATION_ERROR', '요청 본문이 올바르지 않아요');
  }
  const password = (body as Record<string, unknown>).password;
  if (typeof password !== 'string' || password === '') {
    throw new AppError(400, 'VALIDATION_ERROR', '비밀번호를 입력해주세요');
  }
  return { password };
}
