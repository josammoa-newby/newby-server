import { AppError } from '../lib/AppError.js';
import {
  ALLOWED_EMOJIS,
  DEFAULT_LIST_LIMIT,
  MAX_COMMENT_CONTENT,
  MAX_LIST_LIMIT,
  MAX_POST_CONTENT,
  MAX_TITLE,
  POST_CATEGORIES,
} from './communityConstants.js';
import type { PostCategory } from './communityConstants.js';
import { decodeCursor } from './communityView.js';
import type { PostCursor } from './communityView.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(message: string): never {
  throw new AppError(400, 'VALIDATION_ERROR', message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isCategory(value: unknown): value is PostCategory {
  return typeof value === 'string' && (POST_CATEGORIES as readonly string[]).includes(value);
}

function readCategory(value: unknown): PostCategory {
  if (!isCategory(value)) invalid(`category 는 ${POST_CATEGORIES.join(', ')} 중 하나여야 합니다.`);
  return value;
}

function readText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') invalid(`${field} 는 문자열이어야 합니다.`);
  const trimmed = value.trim();
  if (!trimmed) invalid(`${field} 를 입력해 주세요.`);
  if (trimmed.length > max) invalid(`${field} 는 ${max}자 이하여야 합니다.`);
  return trimmed;
}

export interface PostCreateInput {
  category: PostCategory;
  title: string;
  content: string;
}

export interface PostPatchInput {
  category?: PostCategory;
  title?: string;
  content?: string;
}

export function validatePostCreate(body: unknown): PostCreateInput {
  if (!isObject(body)) invalid('요청 본문이 올바르지 않습니다.');
  return {
    category: readCategory(body.category),
    title: readText(body.title, 'title', MAX_TITLE),
    content: readText(body.content, 'content', MAX_POST_CONTENT),
  };
}

export function validatePostPatch(body: unknown): PostPatchInput {
  if (!isObject(body)) invalid('요청 본문이 올바르지 않습니다.');
  const patch: PostPatchInput = {};
  if (body.category !== undefined) patch.category = readCategory(body.category);
  if (body.title !== undefined) patch.title = readText(body.title, 'title', MAX_TITLE);
  if (body.content !== undefined) patch.content = readText(body.content, 'content', MAX_POST_CONTENT);
  if (Object.keys(patch).length === 0) invalid('수정할 항목(category, title, content)이 없습니다.');
  return patch;
}

export interface PostListQuery {
  category?: PostCategory;
  sort: 'popular' | 'latest';
  limit: number;
  cursor?: PostCursor;
}

export function validatePostListQuery(query: unknown): PostListQuery {
  const q = isObject(query) ? query : {};
  const result: PostListQuery = { sort: 'latest', limit: DEFAULT_LIST_LIMIT };
  if (q.category !== undefined) result.category = readCategory(q.category);
  if (q.sort !== undefined) {
    if (q.sort !== 'popular' && q.sort !== 'latest') invalid('sort 는 popular 또는 latest 여야 합니다.');
    result.sort = q.sort;
  }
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

export function validateReaction(body: unknown): string {
  if (!isObject(body)) invalid('요청 본문이 올바르지 않습니다.');
  if (typeof body.emoji !== 'string' || !(ALLOWED_EMOJIS as readonly string[]).includes(body.emoji)) {
    invalid(`emoji 는 ${ALLOWED_EMOJIS.join(' ')} 중 하나여야 합니다.`);
  }
  return body.emoji;
}

export interface CommentCreateInput {
  content: string;
  parentId: string | null;
}

export function validateCommentCreate(body: unknown): CommentCreateInput {
  if (!isObject(body)) invalid('요청 본문이 올바르지 않습니다.');
  const content = readText(body.content, 'content', MAX_COMMENT_CONTENT);
  let parentId: string | null = null;
  if (body.parentId !== undefined && body.parentId !== null) {
    if (typeof body.parentId !== 'string' || !UUID_PATTERN.test(body.parentId)) invalid('parentId 는 uuid 여야 합니다.');
    parentId = body.parentId;
  }
  return { content, parentId };
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

// 형식이 잘못된 id 는 없는 글/댓글과 똑같이 404 로 처리한다.
export function validatePostId(id: unknown): string {
  if (!isUuid(id)) throw new AppError(404, 'POST_NOT_FOUND', '글을 찾을 수 없습니다.');
  return id;
}

export function validateCommentId(id: unknown): string {
  if (!isUuid(id)) throw new AppError(404, 'COMMENT_NOT_FOUND', '댓글을 찾을 수 없습니다.');
  return id;
}
