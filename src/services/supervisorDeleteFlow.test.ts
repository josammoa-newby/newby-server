import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { removeSupervisor } from './supervisorDeleteFlow.js';
import type { SupervisorDeleteDeps } from './supervisorDeleteFlow.js';

// supervisor_profile 을 메모리에서 흉내 낸다. FK(ai_sessions set null, persona_feedback cascade)와
// 실제 DB 동작은 검증하지 않는다. 서버 흐름(소유권, 승격 규칙, 오류 처리)만 고정한다.
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface Row {
  id: string;
  userId: string;
  isDefault: boolean;
  createdAt: number;
}

function makeDb(rows: Row[], { failPromote = false } = {}) {
  const state = { rows, promoted: [] as string[] };
  const deps: SupervisorDeleteDeps = {
    async deleteOwned(userId, id) {
      const i = state.rows.findIndex((r) => r.id === id && r.userId === userId);
      if (i < 0) return null;
      const [row] = state.rows.splice(i, 1);
      return { wasDefault: row.isDefault };
    },
    async promoteLatest(userId) {
      if (failPromote) throw new Error('db down');
      const latest = state.rows.filter((r) => r.userId === userId).sort((a, b) => b.createdAt - a.createdAt)[0];
      if (!latest) return false;
      latest.isDefault = true;
      state.promoted.push(latest.id);
      return true;
    },
  };
  const list = (userId: string) =>
    state.rows.filter((r) => r.userId === userId).sort((a, b) => b.createdAt - a.createdAt).map((r) => r.id);
  return { state, deps, list };
}

const seed = (): Row[] => [
  { id: ID(1), userId: 'u1', isDefault: true, createdAt: 1 },
  { id: ID(2), userId: 'u1', isDefault: false, createdAt: 2 },
  { id: ID(3), userId: 'u1', isDefault: false, createdAt: 3 },
  { id: ID(9), userId: 'u2', isDefault: true, createdAt: 1 },
];

async function code(promise: Promise<unknown>): Promise<[number, string]> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof AppError);
    return [err.status, err.code];
  }
  throw new Error('오류가 나야 한다');
}

describe('removeSupervisor', () => {
  it('내 상사 삭제 성공: { id } 를 돌려주고 목록에서 사라진다', async () => {
    const db = makeDb(seed());
    assert.deepEqual(await removeSupervisor(db.deps, 'u1', ID(2)), { id: ID(2) });
    assert.deepEqual(db.list('u1'), [ID(3), ID(1)]);
    assert.deepEqual(db.state.promoted, []);
  });

  it('남의 상사는 404 이고 지워지지 않는다', async () => {
    const db = makeDb(seed());
    assert.deepEqual(await code(removeSupervisor(db.deps, 'u1', ID(9))), [404, 'SUPERVISOR_NOT_FOUND']);
    assert.equal(db.state.rows.length, 4);
  });

  it('없는 id 는 404', async () => {
    const db = makeDb(seed());
    assert.deepEqual(await code(removeSupervisor(db.deps, 'u1', ID(77))), [404, 'SUPERVISOR_NOT_FOUND']);
  });

  it('잘못된 id 형식은 DB 를 건드리지 않고 기존 상사 라우트와 같은 404', async () => {
    const db = makeDb(seed());
    assert.deepEqual(await code(removeSupervisor(db.deps, 'u1', 'abc')), [404, 'SUPERVISOR_NOT_FOUND']);
    assert.equal(db.state.rows.length, 4);
  });

  it('이미 지운 id 를 다시 지우면 404', async () => {
    const db = makeDb(seed());
    await removeSupervisor(db.deps, 'u1', ID(2));
    assert.deepEqual(await code(removeSupervisor(db.deps, 'u1', ID(2))), [404, 'SUPERVISOR_NOT_FOUND']);
  });

  it('기본 상사를 지우면 남은 상사 중 가장 최근 상사가 기본이 된다', async () => {
    const db = makeDb(seed());
    await removeSupervisor(db.deps, 'u1', ID(1));
    assert.deepEqual(db.state.promoted, [ID(3)]);
    assert.deepEqual(db.state.rows.filter((r) => r.userId === 'u1' && r.isDefault).map((r) => r.id), [ID(3)]);
    assert.equal(db.state.rows.find((r) => r.id === ID(9))!.isDefault, true);
  });

  it('마지막 남은 상사를 지우면 승격할 상사가 없다', async () => {
    const db = makeDb([{ id: ID(1), userId: 'u1', isDefault: true, createdAt: 1 }]);
    assert.deepEqual(await removeSupervisor(db.deps, 'u1', ID(1)), { id: ID(1) });
    assert.deepEqual(db.list('u1'), []);
    assert.deepEqual(db.state.promoted, []);
  });

  it('기본이 아닌 상사를 지울 때는 승격하지 않는다', async () => {
    const db = makeDb(seed());
    await removeSupervisor(db.deps, 'u1', ID(3));
    assert.deepEqual(db.state.promoted, []);
    assert.equal(db.state.rows.find((r) => r.id === ID(1))!.isDefault, true);
  });

  it('승격이 실패해도 삭제 결과는 그대로 돌려준다', async () => {
    const db = makeDb(seed(), { failPromote: true });
    const original = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await removeSupervisor(db.deps, 'u1', ID(1)), { id: ID(1) });
    } finally {
      console.error = original;
    }
    assert.deepEqual(db.list('u1'), [ID(3), ID(2)]);
  });
});
