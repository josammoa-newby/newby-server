import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decodeCursor,
  displayName,
  encodeCursor,
  groupComments,
  popularScore,
  previewReactions,
  rankPopular,
  summarizeReactions,
  toAuthor,
} from './communityView.js';

const r = (emoji: string, user_id: string, created_at = '2026-12-01T00:00:00Z') => ({ emoji, user_id, created_at });

describe('작성자 표시', () => {
  it('닉네임이 있으면 닉네임, 없으면 이름', () => {
    assert.equal(displayName({ name: '홍길동', nickname: '길동' }), '길동');
    assert.equal(displayName({ name: '홍길동', nickname: null }), '홍길동');
    assert.equal(displayName({ name: '홍길동', nickname: '   ' }), '홍길동');
  });
  it('author 는 nickname 과 level 두 개만 있다 (xp, name, username, email 없음)', () => {
    const a = toAuthor({ name: '홍길동', nickname: null, xp: 60 });
    assert.deepEqual(Object.keys(a).sort(), ['level', 'nickname']);
    assert.deepEqual(a, { nickname: '홍길동', level: 2 });
  });
  it('level 은 xp 로 계산한다. user_stats 행이 없으면(xp null) Lv.1', () => {
    assert.equal(toAuthor({ name: 'a', nickname: null, xp: null }).level, 1);
    assert.equal(toAuthor({ name: 'a', nickname: null, xp: 0 }).level, 1);
    assert.equal(toAuthor({ name: 'a', nickname: null, xp: 49 }).level, 1);
    assert.equal(toAuthor({ name: 'a', nickname: null, xp: 50 }).level, 2);
    assert.equal(toAuthor({ name: 'a', nickname: null, xp: 1200 }).level, 7);
    assert.equal(toAuthor({ name: 'a', nickname: null, xp: 99999 }).level, 7);
  });
});

describe('반응 집계', () => {
  const rows = [r('👍', 'u1'), r('👍', 'u2'), r('🔥', 'u1'), r('😆', 'u3'), r('😆', 'u2'), r('😭', 'u4')];
  it('개수 내림차순, 같으면 허용 목록 순서, mine 표시', () => {
    assert.deepEqual(summarizeReactions(rows, 'u1'), [
      { emoji: '👍', count: 2, mine: true },
      { emoji: '😆', count: 2, mine: false },
      { emoji: '😭', count: 1, mine: false },
      { emoji: '🔥', count: 1, mine: true },
    ]);
  });
  it('반응이 없으면 빈 배열', () => assert.deepEqual(summarizeReactions([], 'u1'), []));
  it('미리보기: 상위 3개 이모지, 서로 다른 사용자 수, 가장 최근 반응한 사람', () => {
    const preview = previewReactions([
      r('👍', 'u1', '2026-12-01T00:00:00Z'),
      r('👍', 'u2', '2026-12-02T00:00:00Z'),
      r('🔥', 'u1', '2026-12-03T00:00:00Z'),
      r('😆', 'u3', '2026-12-05T00:00:00Z'),
      r('😭', 'u4', '2026-12-04T00:00:00Z'),
    ]);
    assert.deepEqual(preview, { emojis: ['👍', '😆', '😭'], reactorCount: 4, lastReactorId: 'u3' });
  });
  it('반응이 없으면 lastReactorId 는 null', () => {
    assert.deepEqual(previewReactions([]), { emojis: [], reactorCount: 0, lastReactorId: null });
  });
});

describe('인기 점수와 정렬', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  const c = (id: string, created_at: string, commentCount: number, reactionCount: number) => ({ id, created_at, commentCount, reactionCount });

  it('점수 = 반응 수 + 댓글 수 x 2', () => {
    assert.equal(popularScore({ commentCount: 3, reactionCount: 4 }), 10);
  });
  it('점수 내림차순, 같으면 최신순', () => {
    const ranked = rankPopular(
      [
        c('a', '2026-12-10T00:00:00Z', 0, 5), // 5
        c('b', '2026-12-11T00:00:00Z', 3, 0), // 6
        c('c', '2026-12-12T00:00:00Z', 0, 5), // 5, a 보다 최신
        c('d', '2026-12-13T00:00:00Z', 0, 1), // 1
      ],
      now,
    );
    assert.deepEqual(ranked.map((x) => x.id), ['b', 'c', 'a', 'd']);
  });
  it('최근 14일 글만 대상 (경계 포함)', () => {
    const ranked = rankPopular(
      [c('old', '2026-11-29T23:59:59Z', 100, 100), c('edge', '2026-11-30T00:00:00Z', 1, 0), c('new', '2026-12-13T00:00:00Z', 0, 0)],
      now,
    );
    assert.deepEqual(ranked.map((x) => x.id), ['edge', 'new']);
  });
  it('상위 30개까지만', () => {
    const items = Array.from({ length: 40 }, (_, i) => c(`p${String(i).padStart(2, '0')}`, '2026-12-13T00:00:00Z', 0, i));
    const ranked = rankPopular(items, now);
    assert.equal(ranked.length, 30);
    assert.equal(ranked[0].id, 'p39');
  });
});

describe('cursor', () => {
  const cursor = { createdAt: '2026-12-13T02:08:41.663289+00:00', id: '11111111-1111-4111-8111-111111111111' };
  it('인코딩한 값을 그대로 복원한다 (마이크로초 보존)', () => {
    assert.deepEqual(decodeCursor(encodeCursor(cursor)), cursor);
  });
  it('불투명 문자열이다 (URL 에 안전한 문자만)', () => {
    assert.match(encodeCursor(cursor), /^[A-Za-z0-9_-]+$/);
  });
  it('잘못된 값은 null', () => {
    for (const v of ['', 'abc', '%%%', Buffer.from('{}').toString('base64url'), Buffer.from('["x","y"]').toString('base64url')]) {
      assert.equal(decodeCursor(v), null, v);
    }
  });
});

describe('댓글 묶기', () => {
  const row = (id: string, parent_id: string | null, created_at: string) => ({ id, parent_id, created_at });
  it('최상위는 created_at 오름차순, 답글도 오름차순으로 부모 아래에 묶는다', () => {
    const groups = groupComments([
      row('r2', 'c1', '2026-12-01T00:00:03Z'),
      row('c2', null, '2026-12-01T00:00:02Z'),
      row('r1', 'c1', '2026-12-01T00:00:01.5Z'),
      row('c1', null, '2026-12-01T00:00:01Z'),
      row('r3', 'c2', '2026-12-01T00:00:04Z'),
    ]);
    assert.deepEqual(groups.map((g) => [g.comment.id, g.replies.map((x) => x.id)]), [
      ['c1', ['r1', 'r2']],
      ['c2', ['r3']],
    ]);
  });
  it('부모가 목록에 없는 답글은 버린다', () => {
    assert.deepEqual(groupComments([row('r1', 'missing', '2026-12-01T00:00:00Z')]), []);
  });
});
