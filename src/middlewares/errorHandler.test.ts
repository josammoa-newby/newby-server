import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import type { Request, Response } from 'express';
import { AppError } from '../lib/AppError.js';
import { errorHandler } from './errorHandler.js';

function run(err: unknown) {
  const out = { status: 0, body: undefined as unknown };
  const res = {
    headersSent: false,
    status(code: number) {
      out.status = code;
      return this;
    },
    json(body: unknown) {
      out.body = body;
      return this;
    },
  } as unknown as Response;
  const spy = mock.method(console, 'error', () => {});
  errorHandler(err, {} as Request, res, () => {});
  const logs = spy.mock.calls.map((c) => String(c.arguments[0]));
  spy.mock.restore();
  return { ...out, logs };
}

describe('errorHandler', () => {
  it('DB 장애는 503 DB_UNAVAILABLE 과 한 줄 로그', () => {
    const r = run({ message: '<!DOCTYPE html><html><body>526 Invalid SSL certificate</body></html>' });
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, {
      success: false,
      data: null,
      error: { code: 'DB_UNAVAILABLE', message: '일시적으로 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.' },
    });
    assert.equal(r.logs.length, 1);
    assert.ok(!r.logs[0].includes('<'));
  });

  it('기존 AppError 는 그대로', () => {
    const r = run(new AppError(409, 'CONFLICT', 'dup'));
    assert.equal(r.status, 409);
  });

  it('일반 에러는 500 INTERNAL_ERROR', () => {
    const r = run(new Error('boom'));
    assert.equal(r.status, 500);
    assert.deepEqual((r.body as { error: { code: string } }).error.code, 'INTERNAL_ERROR');
  });
});
