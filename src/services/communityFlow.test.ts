import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { isDbUnavailable } from '../lib/dbError.js';
import type { CommentRow, PostDetailRow, PostRow, PostSummary } from '../repositories/communityRepository.js';
import {
  createComment,
  createPost,
  deleteComment,
  deletePost,
  getPost,
  listComments,
  listPosts,
  toggleReaction,
  updatePost,
} from './communityFlow.js';
import type { CommunityDeps } from './communityFlow.js';
import { decodeCursor } from './communityView.js';
import type { AuthorSource, ReactionRow } from './communityView.js';

// 메모리 가짜 DB. 서버 흐름(권한, 검증 순서, 응답 모양)을 확인한다. SQL 자체는 검증하지 않는다.
function makeDb() {
  const state = {
    now: new Date('2026-12-14T00:00:00Z'),
    seq: 0,
    posts: [] as PostRow[],
    reactions: [] as (ReactionRow & { post_id: string })[],
    comments: [] as CommentRow[],
    authors: new Map<string, AuthorSource>(),
    authorCalls: 0,
  };
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const stamp = () => new Date(state.now.getTime() + state.seq * 1000).toISOString();
  const statsOf = (p: PostRow): { commentCount: number; reactions: ReactionRow[] } => ({
    commentCount: state.comments.filter((c) => c.post_id === p.id).length,
    reactions: state.reactions.filter((r) => r.post_id === p.id).map(({ emoji, user_id, created_at }) => ({ emoji, user_id, created_at })),
  });
  const summary = (p: PostRow): PostSummary => ({
    id: p.id, user_id: p.user_id, category: p.category, title: p.title, created_at: p.created_at, accepted_comment_id: p.accepted_comment_id, ...statsOf(p),
  });
  const sorted = (rows: PostRow[]) => [...rows].sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));

  const deps: CommunityDeps = {
    async listLatest({ category, limit, cursor }) {
      return sorted(state.posts)
        .filter((p) => !category || p.category === category)
        .filter((p) => !cursor || p.created_at < cursor.createdAt || (p.created_at === cursor.createdAt && p.id < cursor.id))
        .slice(0, limit)
        .map(summary);
    },
    async listSince({ category, since, limit }) {
      return sorted(state.posts).filter((p) => (!category || p.category === category) && p.created_at >= since).slice(0, limit).map(summary);
    },
    async findDetail(id) {
      const p = state.posts.find((x) => x.id === id);
      return p ? { ...p, ...statsOf(p) } : null;
    },
    async postExists(id) {
      return state.posts.some((p) => p.id === id);
    },
    async findPostMeta(id) {
      const p = state.posts.find((x) => x.id === id);
      return p ? { id: p.id, user_id: p.user_id, accepted_comment_id: p.accepted_comment_id } : null;
    },
    async isBookmarked() {
      return false;
    },
    async insertPost(userId, input) {
      state.seq += 1;
      const row: PostRow = { id: uuid(state.seq), user_id: userId, ...input, created_at: stamp(), updated_at: stamp(), accepted_comment_id: null };
      state.posts.push(row);
      return row;
    },
    async updateOwned(userId, id, patch) {
      const p = state.posts.find((x) => x.id === id && x.user_id === userId);
      if (!p) return null;
      Object.assign(p, patch);
      return p;
    },
    async deleteOwned(userId, id) {
      const i = state.posts.findIndex((x) => x.id === id && x.user_id === userId);
      if (i < 0) return false;
      state.posts.splice(i, 1);
      return true;
    },
    async toggleReaction(postId, userId, emoji) {
      const i = state.reactions.findIndex((r) => r.post_id === postId && r.user_id === userId && r.emoji === emoji);
      if (i >= 0) {
        state.reactions.splice(i, 1);
        return false;
      }
      state.seq += 1;
      state.reactions.push({ post_id: postId, user_id: userId, emoji, created_at: stamp() });
      return true;
    },
    async listReactions(postId) {
      return state.reactions.filter((r) => r.post_id === postId).map(({ emoji, user_id, created_at }) => ({ emoji, user_id, created_at }));
    },
    async listComments(postId, limit) {
      return state.comments.filter((c) => c.post_id === postId).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).slice(0, limit);
    },
    async findComment(id) {
      return state.comments.find((c) => c.id === id) ?? null;
    },
    async insertComment({ postId, userId, parentId, content }) {
      state.seq += 1;
      const row: CommentRow = { id: uuid(1000 + state.seq), post_id: postId, user_id: userId, parent_id: parentId, content, created_at: stamp() };
      state.comments.push(row);
      return row;
    },
    async deleteCommentOwned(userId, id) {
      const c = state.comments.find((x) => x.id === id && x.user_id === userId);
      if (!c) return false;
      // 부모를 지우면 답글도 함께 지워진다 (DB on delete cascade)
      state.comments = state.comments.filter((x) => x.id !== id && x.parent_id !== id);
      return true;
    },
    async findAuthors(ids) {
      state.authorCalls += 1;
      const map = new Map<string, AuthorSource>();
      for (const id of ids) {
        const a = state.authors.get(id);
        if (a) map.set(id, a);
      }
      return map;
    },
    now: () => state.now,
  };
  state.authors.set('u1', { name: '김하나', nickname: '하나', xp: 60 });
  state.authors.set('u2', { name: '이두리', nickname: null, xp: null });
  state.authors.set('u3', { name: '박세찌', nickname: '세찌', xp: 1300 });
  return { state, deps };
}

const input = (over: Record<string, unknown> = {}) => ({ category: 'work' as const, title: '제목', content: '내용', ...over });
const notFound = (code: string) => (e: unknown) => e instanceof AppError && e.status === 404 && e.code === code;
const badRequest = (e: unknown) => e instanceof AppError && e.status === 400 && e.code === 'VALIDATION_ERROR';
const latest = { sort: 'latest' as const, limit: 20 };

describe('글 작성과 조회', () => {
  it('작성하면 상세 모양으로 돌려준다 (작성자는 nickname, level 만)', async () => {
    const { deps } = makeDb();
    const post = await createPost('u1', input(), deps);
    assert.deepEqual(post.author, { nickname: '하나', level: 2 });
    assert.equal(post.isMine, true);
    assert.equal(post.commentCount, 0);
    assert.deepEqual(post.reactions, []);
    assert.equal(post.content, '내용');
  });

  it('nickname 이 없으면 name, user_stats 가 없으면 Lv.1', async () => {
    const { deps } = makeDb();
    const post = await createPost('u2', input(), deps);
    assert.deepEqual(post.author, { nickname: '이두리', level: 1 });
  });

  it('응답에 username, email, xp 같은 내부 값이 없다', async () => {
    const { state, deps } = makeDb();
    state.authors.set('u1', { name: '김하나', nickname: '하나', xp: 60, username: 'secret_user', email: 'a@b.c' } as AuthorSource);
    const post = await createPost('u1', input(), deps);
    await toggleReaction('u3', post.id, '👍', deps);
    const text = JSON.stringify([post, await listPosts('u3', latest, deps), await listComments('u3', post.id, deps)]);
    for (const secret of ['secret_user', 'a@b.c', '"xp"', 'username', 'email']) assert.ok(!text.includes(secret), secret);
  });

  it('없는 글은 404 POST_NOT_FOUND', async () => {
    const { deps } = makeDb();
    await assert.rejects(getPost('u1', '00000000-0000-4000-8000-0000000000ff', deps), notFound('POST_NOT_FOUND'));
  });
});

describe('남의 글 수정과 삭제', () => {
  it('내 글은 수정할 수 있고 category 도 바꿀 수 있다', async () => {
    const { deps } = makeDb();
    const post = await createPost('u1', input(), deps);
    const updated = await updatePost('u1', post.id, { title: '새 제목', category: 'free' }, deps);
    assert.equal(updated.title, '새 제목');
    assert.equal(updated.category, 'free');
    assert.equal(updated.content, '내용');
  });

  it('남의 글 수정과 삭제는 404 로 처리하고 글은 그대로다', async () => {
    const { state, deps } = makeDb();
    const post = await createPost('u1', input(), deps);
    await assert.rejects(updatePost('u2', post.id, { title: '해킹' }, deps), notFound('POST_NOT_FOUND'));
    await assert.rejects(deletePost('u2', post.id, deps), notFound('POST_NOT_FOUND'));
    assert.equal(state.posts[0].title, '제목');
    assert.deepEqual(await deletePost('u1', post.id, deps), { id: post.id });
    assert.equal(state.posts.length, 0);
  });
});

describe('목록: 최신순과 cursor', () => {
  async function seed(n: number) {
    const db = makeDb();
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push((await createPost('u1', input({ title: `글${i}` }), db.deps)).id);
    return { ...db, ids };
  }

  it('최신 글이 먼저 나오고 본문(content)은 내려가지 않는다', async () => {
    const { deps } = await seed(3);
    const { items } = await listPosts('u1', latest, deps);
    assert.deepEqual(items.map((i) => i.title), ['글2', '글1', '글0']);
    assert.ok(items.every((i) => !('content' in i)));
    assert.deepEqual(Object.keys(items[0]).sort(), ['author', 'category', 'commentCount', 'createdAt', 'hasAccepted', 'id', 'isMine', 'reactionPreview', 'title']);
  });

  it('limit 개씩 끊어서 cursor 로 이어지고 중복과 누락이 없다', async () => {
    const { deps } = await seed(5);
    const seen: string[] = [];
    let cursor = undefined as ReturnType<typeof decodeCursor> | undefined;
    const pages: number[] = [];
    for (let guard = 0; guard < 10; guard++) {
      const page = await listPosts('u1', { sort: 'latest', limit: 2, cursor: cursor ?? undefined }, deps);
      pages.push(page.items.length);
      seen.push(...page.items.map((i) => i.title));
      if (!page.nextCursor) break;
      cursor = decodeCursor(page.nextCursor);
      assert.ok(cursor);
    }
    assert.deepEqual(pages, [2, 2, 1]);
    assert.deepEqual(seen, ['글4', '글3', '글2', '글1', '글0']);
  });

  it('정확히 limit 개만 남았을 때는 nextCursor 가 null 이다', async () => {
    const { deps } = await seed(4);
    const first = await listPosts('u1', { sort: 'latest', limit: 2, cursor: undefined }, deps);
    assert.ok(first.nextCursor);
    const second = await listPosts('u1', { sort: 'latest', limit: 2, cursor: decodeCursor(first.nextCursor!)! }, deps);
    assert.equal(second.items.length, 2);
    assert.equal(second.nextCursor, null);
  });

  it('카테고리 필터', async () => {
    const { deps } = makeDb();
    await createPost('u1', input({ category: 'free', title: 'F' }), deps);
    await createPost('u1', input({ category: 'work', title: 'W' }), deps);
    const { items } = await listPosts('u1', { ...latest, category: 'free' }, deps);
    assert.deepEqual(items.map((i) => i.title), ['F']);
  });

  it('작성자 조회는 목록 한 번에 한 번만 한다 (N+1 없음)', async () => {
    const { state, deps } = await seed(5);
    state.authorCalls = 0;
    await listPosts('u1', latest, deps);
    assert.equal(state.authorCalls, 1);
  });

  it('반응 미리보기: 이모지 상위 3개, 반응한 사람 수, 가장 최근 반응한 사람의 닉네임', async () => {
    const { deps } = await seed(1);
    const [{ id }] = (await listPosts('u1', latest, deps)).items;
    await toggleReaction('u1', id, '👍', deps);
    await toggleReaction('u2', id, '👍', deps);
    await toggleReaction('u2', id, '🔥', deps);
    await toggleReaction('u3', id, '😆', deps);
    const [item] = (await listPosts('u1', latest, deps)).items;
    assert.deepEqual(item.reactionPreview, { emojis: ['👍', '😆', '🔥'], reactorCount: 3, lastReactor: '세찌' });
  });

  it('반응이 없으면 lastReactor 는 null, isMine 은 내 글일 때만 true', async () => {
    const { deps } = await seed(1);
    const mine = (await listPosts('u1', latest, deps)).items[0];
    const other = (await listPosts('u2', latest, deps)).items[0];
    assert.deepEqual(mine.reactionPreview, { emojis: [], reactorCount: 0, lastReactor: null });
    assert.equal(mine.isMine, true);
    assert.equal(other.isMine, false);
  });
});

describe('목록: 인기순', () => {
  it('점수(반응 + 댓글 x 2)순으로 최대 30개, nextCursor 는 항상 null', async () => {
    const { deps } = makeDb();
    const a = await createPost('u1', input({ title: 'A' }), deps); // 반응 2 = 2
    const b = await createPost('u1', input({ title: 'B' }), deps); // 댓글 2 = 4
    const c = await createPost('u1', input({ title: 'C' }), deps); // 점수 0
    await toggleReaction('u1', a.id, '👍', deps);
    await toggleReaction('u2', a.id, '👍', deps);
    await createComment('u2', b.id, { content: 'x', parentId: null }, deps);
    await createComment('u3', b.id, { content: 'y', parentId: null }, deps);
    const popular = await listPosts('u1', { sort: 'popular', limit: 1, cursor: undefined }, deps);
    assert.deepEqual(popular.items.map((i) => i.title), ['B', 'A', 'C']); // limit 은 인기순에서 쓰지 않는다
    assert.equal(popular.nextCursor, null);
    assert.equal(c.title, 'C');
  });

  it('14일이 지난 글은 인기순에서 빠진다', async () => {
    const { state, deps } = makeDb();
    await createPost('u1', input({ title: '오래됨' }), deps);
    state.now = new Date('2026-12-30T00:00:00Z');
    await createPost('u1', input({ title: '최근' }), deps);
    const popular = await listPosts('u1', { sort: 'popular', limit: 20, cursor: undefined }, deps);
    assert.deepEqual(popular.items.map((i) => i.title), ['최근']);
  });
});

describe('반응 토글', () => {
  it('두 번 토글하면 원래대로 돌아온다', async () => {
    const { deps } = makeDb();
    const post = await createPost('u1', input(), deps);
    const on = await toggleReaction('u2', post.id, '🔥', deps);
    assert.deepEqual(on, [{ emoji: '🔥', count: 1, mine: true }]);
    const off = await toggleReaction('u2', post.id, '🔥', deps);
    assert.deepEqual(off, []);
  });

  it('한 사람이 여러 이모지를 달 수 있고 mine 은 본인 기준이다', async () => {
    const { deps } = makeDb();
    const post = await createPost('u1', input(), deps);
    await toggleReaction('u2', post.id, '👍', deps);
    await toggleReaction('u2', post.id, '🔥', deps);
    const forU1 = await toggleReaction('u1', post.id, '👍', deps);
    assert.deepEqual(forU1, [
      { emoji: '👍', count: 2, mine: true },
      { emoji: '🔥', count: 1, mine: false },
    ]);
    assert.equal((await getPost('u2', post.id, deps)).reactions.every((r) => r.mine || r.count === 2), true);
  });

  it('없는 글은 404', async () => {
    const { deps } = makeDb();
    await assert.rejects(toggleReaction('u1', '00000000-0000-4000-8000-0000000000ff', '👍', deps), notFound('POST_NOT_FOUND'));
  });
});

describe('댓글과 1단계 답글', () => {
  async function setup() {
    const db = makeDb();
    const post = await createPost('u1', input(), db.deps);
    const top = (await createComment('u2', post.id, { content: '최상위', parentId: null }, db.deps)) as { id: string };
    return { ...db, post, top };
  }

  it('최상위 댓글은 replyCount 0 과 빈 replies 로 돌려준다', async () => {
    const { deps, post } = await setup();
    const c = await createComment('u1', post.id, { content: '또', parentId: null }, deps);
    assert.deepEqual({ parentId: (c as { parentId: unknown }).parentId, replyCount: (c as { replyCount: number }).replyCount }, { parentId: null, replyCount: 0 });
  });

  it('최상위 댓글에는 답글을 달 수 있고 목록에 묶여서 나온다', async () => {
    const { deps, post, top } = await setup();
    const reply = await createComment('u1', post.id, { content: '답글1', parentId: top.id }, deps);
    assert.equal((reply as { parentId: string }).parentId, top.id);
    assert.ok(!('replyCount' in reply));
    await createComment('u3', post.id, { content: '답글2', parentId: top.id }, deps);
    const list = await listComments('u1', post.id, deps);
    assert.equal(list.length, 1);
    assert.equal(list[0].replyCount, 2);
    assert.deepEqual(list[0].replies.map((r) => r.content), ['답글1', '답글2']);
    assert.deepEqual(list[0].replies[0].author, { nickname: '하나', level: 2 });
    assert.equal(list[0].replies[0].isMine, true);
    assert.equal(list[0].isMine, false);
    assert.equal((await getPost('u1', post.id, deps)).commentCount, 3);
  });

  it('답글에 다시 답글을 달면 400', async () => {
    const { deps, post, top } = await setup();
    const reply = (await createComment('u1', post.id, { content: '답글', parentId: top.id }, deps)) as { id: string };
    await assert.rejects(createComment('u3', post.id, { content: '3단계', parentId: reply.id }, deps), badRequest);
  });

  it('다른 글의 댓글이나 없는 댓글을 부모로 지정하면 400', async () => {
    const { deps, top } = await setup();
    const other = await createPost('u3', input(), deps);
    await assert.rejects(createComment('u3', other.id, { content: 'x', parentId: top.id }, deps), badRequest);
    await assert.rejects(createComment('u3', other.id, { content: 'x', parentId: '00000000-0000-4000-8000-0000000000ff' }, deps), badRequest);
  });

  it('없는 글에는 댓글을 달 수 없고 목록도 404', async () => {
    const { deps } = makeDb();
    const ghost = '00000000-0000-4000-8000-0000000000ff';
    await assert.rejects(createComment('u1', ghost, { content: 'x', parentId: null }, deps), notFound('POST_NOT_FOUND'));
    await assert.rejects(listComments('u1', ghost, deps), notFound('POST_NOT_FOUND'));
  });

  it('내 댓글만 삭제할 수 있고 남의 댓글은 404, 부모를 지우면 답글도 사라진다', async () => {
    const { deps, post, top, state } = await setup();
    await createComment('u1', post.id, { content: '답글', parentId: top.id }, deps);
    await assert.rejects(deleteComment('u3', top.id, deps), notFound('COMMENT_NOT_FOUND'));
    assert.equal(state.comments.length, 2);
    assert.deepEqual(await deleteComment('u2', top.id, deps), { id: top.id });
    assert.equal(state.comments.length, 0);
    assert.deepEqual(await listComments('u1', post.id, deps), []);
  });
});

describe('DB 장애', () => {
  it('저장소 에러는 그대로 올라가 DB_UNAVAILABLE 로 분류된다', async () => {
    const { deps } = makeDb();
    const html = { message: '<!DOCTYPE html><html><body>526 Invalid SSL certificate</body></html>', code: '' };
    const failing: CommunityDeps = { ...deps, listLatest: async () => { throw html; }, insertPost: async () => { throw html; } };
    await assert.rejects(listPosts('u1', latest, failing), (e: unknown) => e === html && isDbUnavailable(e));
    await assert.rejects(createPost('u1', input(), failing), (e: unknown) => e === html && isDbUnavailable(e));
  });
});
