import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { ALLOWED_EMOJIS } from './communityConstants.js';
import {
  validateCommentCreate,
  validateCommentId,
  validatePostCreate,
  validatePostId,
  validatePostListQuery,
  validatePostPatch,
  validateReaction,
} from './communityValidation.js';
import { encodeCursor } from './communityView.js';

const isValidation = (e: unknown) => e instanceof AppError && e.status === 400 && e.code === 'VALIDATION_ERROR';
const UUID = '11111111-1111-4111-8111-111111111111';
const post = (over: Record<string, unknown> = {}) => ({ category: 'work', title: '제목', content: '내용', ...over });

describe('validatePostCreate', () => {
  it('정상 값과 공백 제거', () => {
    assert.deepEqual(validatePostCreate(post({ title: '  제목  ', content: ' 내용 ' })), { category: 'work', title: '제목', content: '내용' });
  });
  it('카테고리 3개만 허용', () => {
    for (const category of ['work', 'company_life', 'free']) assert.equal(validatePostCreate(post({ category })).category, category);
    for (const category of ['other', '', undefined, null, 1]) assert.throws(() => validatePostCreate(post({ category })), isValidation, String(category));
  });
  it('title 은 1~60자 (공백 제거 후)', () => {
    assert.equal(validatePostCreate(post({ title: '가'.repeat(60) })).title.length, 60);
    assert.throws(() => validatePostCreate(post({ title: '가'.repeat(61) })), isValidation);
    for (const title of ['', '   ', undefined, 1]) assert.throws(() => validatePostCreate(post({ title })), isValidation, String(title));
  });
  it('content 는 1~3000자 (공백 제거 후)', () => {
    assert.equal(validatePostCreate(post({ content: '가'.repeat(3000) })).content.length, 3000);
    assert.throws(() => validatePostCreate(post({ content: '가'.repeat(3001) })), isValidation);
    assert.throws(() => validatePostCreate(post({ content: '  ' })), isValidation);
  });
  it('객체가 아니면 400', () => {
    for (const body of [null, 'x', [], 1]) assert.throws(() => validatePostCreate(body), isValidation);
  });
});

describe('validatePostPatch', () => {
  it('보낸 필드만 돌려주고 category 도 바꿀 수 있다', () => {
    assert.deepEqual(validatePostPatch({ category: 'free' }), { category: 'free' });
    assert.deepEqual(validatePostPatch({ title: ' 새 제목 ' }), { title: '새 제목' });
  });
  it('빈 body 와 잘못된 값은 400', () => {
    assert.throws(() => validatePostPatch({}), isValidation);
    assert.throws(() => validatePostPatch({ category: 'x' }), isValidation);
    assert.throws(() => validatePostPatch({ title: '' }), isValidation);
  });
});

describe('validatePostListQuery', () => {
  it('기본값: latest, limit 20, cursor 없음', () => {
    assert.deepEqual(validatePostListQuery({}), { sort: 'latest', limit: 20 });
    assert.deepEqual(validatePostListQuery(undefined), { sort: 'latest', limit: 20 });
  });
  it('category, sort, limit 1~50', () => {
    assert.equal(validatePostListQuery({ category: 'free' }).category, 'free');
    assert.equal(validatePostListQuery({ sort: 'popular' }).sort, 'popular');
    assert.equal(validatePostListQuery({ limit: '1' }).limit, 1);
    assert.equal(validatePostListQuery({ limit: '50' }).limit, 50);
    for (const limit of ['0', '51', '1.5', 'abc', '']) assert.throws(() => validatePostListQuery({ limit }), isValidation, limit);
    assert.throws(() => validatePostListQuery({ sort: 'hot' }), isValidation);
    assert.throws(() => validatePostListQuery({ category: 'x' }), isValidation);
  });
  it('서버가 만든 cursor 는 통과하고 잘못된 cursor 는 400', () => {
    const cursor = { createdAt: '2026-12-13T02:08:41.663289+00:00', id: UUID };
    assert.deepEqual(validatePostListQuery({ cursor: encodeCursor(cursor) }).cursor, cursor);
    for (const bad of ['', 'abc', '!!!', Buffer.from('[1,2]').toString('base64url'), Buffer.from('not json').toString('base64url'), 'a'.repeat(300)]) {
      assert.throws(() => validatePostListQuery({ cursor: bad }), isValidation, bad.slice(0, 20));
    }
    assert.throws(() => validatePostListQuery({ cursor: ['x'] }), isValidation);
  });
  it('cursor 안에 필터 문법(쉼표, 괄호)이 섞인 값은 거부한다', () => {
    const evil = (createdAt: string, id: string) => Buffer.from(JSON.stringify([createdAt, id])).toString('base64url');
    assert.throws(() => validatePostListQuery({ cursor: evil('2026-12-13T00:00:00Z),id.gt.0', UUID) }), isValidation);
    assert.throws(() => validatePostListQuery({ cursor: evil('2026-12-13T00:00:00Z', `${UUID},user_id.eq.x`) }), isValidation);
  });
});

describe('validateReaction', () => {
  it('허용 목록의 이모지만 통과', () => {
    for (const emoji of ALLOWED_EMOJIS) assert.equal(validateReaction({ emoji }), emoji);
    for (const emoji of ['🙂', 'x', '', undefined, 1, '👍👍']) assert.throws(() => validateReaction({ emoji }), isValidation, String(emoji));
  });
});

describe('validateCommentCreate', () => {
  it('content 1~1000자, parentId 는 선택(uuid)', () => {
    assert.deepEqual(validateCommentCreate({ content: ' 댓글 ' }), { content: '댓글', parentId: null });
    assert.deepEqual(validateCommentCreate({ content: 'x', parentId: UUID }), { content: 'x', parentId: UUID });
    assert.deepEqual(validateCommentCreate({ content: 'x', parentId: null }), { content: 'x', parentId: null });
    assert.equal(validateCommentCreate({ content: '가'.repeat(1000) }).content.length, 1000);
    assert.throws(() => validateCommentCreate({ content: '가'.repeat(1001) }), isValidation);
    assert.throws(() => validateCommentCreate({ content: '  ' }), isValidation);
    assert.throws(() => validateCommentCreate({ content: 'x', parentId: 'abc' }), isValidation);
  });
});

describe('id 검증', () => {
  it('형식이 틀린 id 는 404', () => {
    assert.equal(validatePostId(UUID), UUID);
    assert.throws(() => validatePostId('abc'), (e: unknown) => e instanceof AppError && e.status === 404 && e.code === 'POST_NOT_FOUND');
    assert.throws(() => validateCommentId('abc'), (e: unknown) => e instanceof AppError && e.status === 404 && e.code === 'COMMENT_NOT_FOUND');
  });
});
