import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { AppError } from '../lib/AppError.js';
import { isDbUnavailable } from '../lib/dbError.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import { DELETE_RATE_LIMIT, deleteAccount, INVALID_CREDENTIALS_MESSAGE } from './accountFlow.js';
import type { AccountDeps } from './accountFlow.js';
import { validateAccountDelete } from './accountValidation.js';

function makeDeps(over: Partial<AccountDeps> = {}) {
  const calls = { verify: [] as [string, string][], deleted: [] as string[] };
  const deps: AccountDeps = {
    async findLoginEmail(userId) {
      return userId === 'u1' ? 'u1@example.com' : null;
    },
    async verifyPassword(email, password) {
      calls.verify.push([email, password]);
      return password === 'right-password';
    },
    async deleteAuthUser(userId) {
      calls.deleted.push(userId);
    },
    ...over,
  };
  return { deps, calls };
}

const invalidCredentials = (e: unknown) =>
  e instanceof AppError && e.status === 401 && e.code === 'INVALID_CREDENTIALS' && e.message === INVALID_CREDENTIALS_MESSAGE;

describe('회원 탈퇴 흐름', () => {
  it('비밀번호가 맞으면 auth user 를 삭제하고 { deleted: true } 를 돌려준다', async () => {
    const { deps, calls } = makeDeps();
    assert.deepEqual(await deleteAccount('u1', 'right-password', deps), { deleted: true });
    assert.deepEqual(calls.deleted, ['u1']);
    assert.deepEqual(calls.verify, [['u1@example.com', 'right-password']]);
  });

  it('비밀번호가 틀리면 401 INVALID_CREDENTIALS 이고 삭제하지 않는다', async () => {
    const { deps, calls } = makeDeps();
    await assert.rejects(deleteAccount('u1', 'wrong', deps), invalidCredentials);
    assert.deepEqual(calls.deleted, []);
  });

  it('프로필이 없는 사용자도 같은 오류, 같은 메시지다 (어느 쪽 오류인지 구분되지 않음)', async () => {
    const { deps, calls } = makeDeps();
    await assert.rejects(deleteAccount('ghost', 'right-password', deps), invalidCredentials);
    assert.deepEqual(calls.verify, []);
    assert.deepEqual(calls.deleted, []);
  });

  it('삭제가 실패하면 오류를 그대로 올린다 (성공으로 속이지 않는다)', async () => {
    const boom = new Error('admin delete failed');
    const { deps } = makeDeps({
      async deleteAuthUser() {
        throw boom;
      },
    });
    await assert.rejects(deleteAccount('u1', 'right-password', deps), (e) => e === boom);
  });

  it('인증 서버 장애는 401 로 바꾸지 않고 올려서 DB_UNAVAILABLE 로 분류된다', async () => {
    const outage = Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError' });
    const { deps, calls } = makeDeps({
      async verifyPassword() {
        throw outage;
      },
    });
    await assert.rejects(deleteAccount('u1', 'right-password', deps), (e) => e === outage && isDbUnavailable(e));
    assert.deepEqual(calls.deleted, []);
  });
});

describe('탈퇴 요청 검증', () => {
  it('password 는 비어 있지 않은 문자열이어야 한다', () => {
    assert.deepEqual(validateAccountDelete({ password: 'abc' }), { password: 'abc' });
    // 앞뒤 공백도 비밀번호의 일부이므로 그대로 둔다
    assert.deepEqual(validateAccountDelete({ password: ' a ' }), { password: ' a ' });
    for (const body of [undefined, null, [], {}, { password: '' }, { password: 1 }, { password: null }]) {
      assert.throws(() => validateAccountDelete(body), (e) => e instanceof AppError && e.status === 400 && e.code === 'VALIDATION_ERROR');
    }
  });
});

describe('탈퇴 rate limit', () => {
  it('분당 5회까지 통과하고 6번째는 429 RATE_LIMITED', () => {
    assert.deepEqual(DELETE_RATE_LIMIT, { windowMs: 60_000, max: 5 });
    const limiter = rateLimit(DELETE_RATE_LIMIT);
    const run = (id: string) => {
      try {
        limiter({ user: { id } } as unknown as Request, {} as Response, () => {});
        return 'next';
      } catch (e) {
        return e as AppError;
      }
    };
    for (let i = 0; i < 5; i++) assert.equal(run('u1'), 'next');
    const blocked = run('u1');
    assert.ok(blocked instanceof AppError && blocked.status === 429 && blocked.code === 'RATE_LIMITED');
    assert.equal(run('u2'), 'next');
  });
});
