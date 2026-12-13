import { AppError } from '../lib/AppError.js';
import { DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from './communityConstants.js';
import { isUuid } from './communityValidation.js';
import { decodeCursor } from './communityView.js';
import type { PostCursor } from './communityView.js';

function invalid(message: string): never {
  throw new AppError(400, 'VALIDATION_ERROR', message);
}

// POST /posts/:id/accept 본문: { commentId }
export function validateAccept(body: unknown): string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) invalid('요청 본문이 올바르지 않습니다.');
  const commentId = (body as Record<string, unknown>).commentId;
  if (!isUuid(commentId)) invalid('commentId 는 uuid 여야 합니다.');
  return commentId;
}

export interface PageQuery {
  limit: number;
  cursor?: PostCursor;
}

// /me/saved, /me/posts, /me/comments 의 쿼리: limit(1~50, 기본 20), cursor. 글 목록과 같은 규칙이다.
export function validatePageQuery(query: unknown): PageQuery {
  const q = typeof query === 'object' && query !== null ? (query as Record<string, unknown>) : {};
  const result: PageQuery = { limit: DEFAULT_LIST_LIMIT };
  if (q.limit !== undefined) {
    const n = typeof q.limit === 'string' && q.limit.trim() !== '' ? Number(q.limit) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIST_LIMIT) invalid(`limit 은 1~${MAX_LIST_LIMIT} 사이 정수여야 합니다.`);
    result.limit = n;
  }
  if (q.cursor !== undefined) {
    const cursor = typeof q.cursor === 'string' ? decodeCursor(q.cursor) : null;
    if (!cursor) invalid('cursor 가 올바르지 않습니다.');
    result.cursor = cursor;
  }
  return result;
}
