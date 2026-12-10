import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { checkHealth } from './healthService.js';

describe('checkHealth', () => {
  it('DB 조회가 성공하면 ok, db 모두 true', async () => {
    assert.deepEqual(await checkHealth(async () => {}), { ok: true, db: true });
  });

  it('DB 조회가 실패하면 상세 없이 false 만 돌려준다', async () => {
    const spy = mock.method(console, 'error', () => {});
    const result = await checkHealth(async () => {
      throw new TypeError('fetch failed');
    });
    spy.mock.restore();
    assert.deepEqual(result, { ok: false, db: false });
  });
});
