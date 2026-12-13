import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import type { CommentRow, PostRow, PostSummary } from '../repositories/communityRepository.js';
import { createComment, createPost, deleteComment, getPost, listComments, listPosts } from './communityFlow.js';
import type { CommunityDeps } from './communityFlow.js';
import {
  acceptComment,
  listMyComments,
  listMyPosts,
  listSaved,
  mySummary,
  toggleBookmark,
  toggleHelpful,
  unaccept,
} from './communityExtrasFlow.js';
import type { ExtrasDeps } from './communityExtrasFlow.js';
import { validateAccept, validatePageQuery } from './communityExtrasValidation.js';
import { decodeCursor } from './communityView.js';
import type { AuthorSource } from './communityView.js';

// 메모리 가짜 DB. 서버 흐름(권한, 검증 순서, 응답 모양)을 확인한다. SQL(트리거, 인덱스, 임베드)은 검증하지 않는다.
function makeDb() {
  const state = {
    now: new Date('2026-12-14T00:00:00Z'),
    seq: 0,
    posts: [] as PostRow[],
    comments: [] as CommentRow[],
    helpfuls: [] as { comment_id: string; user_id: string }[],
    bookmarks: [] as { post_id: string; user_id: string; created_at: string }[],
    authors: new Map<string, AuthorSource>(),
    authorCalls: 0,
  };
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const stamp = () => new Date(state.now.getTime() + state.seq * 1000).toISOString();
  const summary = (p: PostRow): PostSummary => ({
    id: p.id,
    user_id: p.user_id,
    category: p.category,
    title: p.title,
    created_at: p.created_at,
    accepted_comment_id: p.accepted_comment_id,
    commentCount: state.comments.filter((c) => c.post_id === p.id).length,
    reactions: [],
  });
  const byNewest = <T extends { created_at: string; id: string }>(rows: T[]) =>
    [...rows].sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));

  const deps: CommunityDeps & ExtrasDeps = {
    async listLatest({ category, userId, limit, cursor }) {
      return byNewest(state.posts)
        .filter((p) => (!category || p.category === category) && (!userId || p.user_id === userId))
        .filter((p) => !cursor || p.created_at < cursor.createdAt || (p.created_at === cursor.createdAt && p.id < cursor.id))
        .slice(0, limit)
        .map(summary);
    },
    async listSince() {
      return [];
    },
    async findDetail(id) {
      const p = state.posts.find((x) => x.id === id);
      return p ? { ...p, commentCount: state.comments.filter((c) => c.post_id === id).length, reactions: [] } : null;
    },
    async postExists(id) {
      return state.posts.some((p) => p.id === id);
    },
    async findPostMeta(id) {
      const p = state.posts.find((x) => x.id === id);
      return p ? { id: p.id, user_id: p.user_id, accepted_comment_id: p.accepted_comment_id } : null;
    },
    async isBookmarked(postId, userId) {
      return state.bookmarks.some((b) => b.post_id === postId && b.user_id === userId);
    },
    async insertPost(userId, input) {
      state.seq += 1;
      const row: PostRow = { id: uuid(state.seq), user_id: userId, ...input, created_at: stamp(), updated_at: stamp(), accepted_comment_id: null };
      state.posts.push(row);
      return row;
    },
    async updateOwned() {
      return null;
    },
    async deleteOwned() {
      return false;
    },
    async toggleReaction() {
      return true;
    },
    async listReactions() {
      return [];
    },
    async listComments(postId, limit) {
      return state.comments
        .filter((c) => c.post_id === postId)
        .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
        .slice(0, limit)
        .map((c) => ({ ...c, helpful_user_ids: state.helpfuls.filter((h) => h.comment_id === c.id).map((h) => h.user_id) }));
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
      const gone = new Set(state.comments.filter((x) => x.id === id || x.parent_id === id).map((x) => x.id));
      state.comments = state.comments.filter((x) => !gone.has(x.id));
      state.helpfuls = state.helpfuls.filter((h) => !gone.has(h.comment_id));
      // 채택된 댓글이 지워지면 DB 가 accepted_comment_id 를 null 로 되돌린다 (on delete set null)
      for (const p of state.posts) if (p.accepted_comment_id && gone.has(p.accepted_comment_id)) p.accepted_comment_id = null;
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

    async toggleHelpful(commentId, userId) {
      const i = state.helpfuls.findIndex((h) => h.comment_id === commentId && h.user_id === userId);
      if (i >= 0) {
        state.helpfuls.splice(i, 1);
        return false;
      }
      state.helpfuls.push({ comment_id: commentId, user_id: userId });
      return true;
    },
    async helpfulState(commentId, viewerId) {
      const rows = state.helpfuls.filter((h) => h.comment_id === commentId);
      return { count: rows.length, mine: rows.some((h) => h.user_id === viewerId) };
    },
    async toggleBookmark(postId, userId) {
      const i = state.bookmarks.findIndex((b) => b.post_id === postId && b.user_id === userId);
      if (i >= 0) {
        state.bookmarks.splice(i, 1);
        return false;
      }
      state.seq += 1;
      state.bookmarks.push({ post_id: postId, user_id: userId, created_at: stamp() });
      return true;
    },
    async setAccepted(postId, ownerId, commentId) {
      const p = state.posts.find((x) => x.id === postId && x.user_id === ownerId);
      if (!p) return false;
      p.accepted_comment_id = commentId;
      return true;
    },
    async listSaved({ userId, limit, cursor }) {
      return [...state.bookmarks]
        .filter((b) => b.user_id === userId && state.posts.some((p) => p.id === b.post_id))
        .sort((a, b) => (a.created_at === b.created_at ? (a.post_id < b.post_id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1))
        .filter((b) => !cursor || b.created_at < cursor.createdAt || (b.created_at === cursor.createdAt && b.post_id < cursor.id))
        .slice(0, limit)
        .map((b) => ({ saved_at: b.created_at, post: summary(state.posts.find((p) => p.id === b.post_id)!) }));
    },
    async listMyComments({ userId, limit, cursor }) {
      return byNewest(state.comments.filter((c) => c.user_id === userId))
        .filter((c) => !cursor || c.created_at < cursor.createdAt || (c.created_at === cursor.createdAt && c.id < cursor.id))
        .slice(0, limit)
        .map((c) => {
          const post = state.posts.find((p) => p.id === c.post_id)!;
          return {
            id: c.id,
            content: c.content,
            created_at: c.created_at,
            parent_id: c.parent_id,
            post: { id: post.id, title: post.title, category: post.category },
            helpfulCount: state.helpfuls.filter((h) => h.comment_id === c.id).length,
          };
        });
    },
    async mySummary(userId) {
      const mine = new Set(state.comments.filter((c) => c.user_id === userId).map((c) => c.id));
      return {
        postCount: state.posts.filter((p) => p.user_id === userId).length,
        commentCount: mine.size,
        acceptedCount: state.posts.filter((p) => p.accepted_comment_id && mine.has(p.accepted_comment_id)).length,
        savedCount: state.bookmarks.filter((b) => b.user_id === userId).length,
      };
    },
  };
  state.authors.set('u1', { name: '김하나', nickname: '하나', xp: 60 });
  state.authors.set('u2', { name: '이두리', nickname: null, xp: null });
  state.authors.set('u3', { name: '박세찌', nickname: '세찌', xp: 1300 });
  return { state, deps };
}

const input = (over: Record<string, unknown> = {}) => ({ category: 'work' as const, title: '제목', content: '내용', ...over });
const status = (code: number, errCode: string) => (e: unknown) => e instanceof AppError && e.status === code && e.code === errCode;
const badRequest = status(400, 'VALIDATION_ERROR');
const FORBIDDEN = ['username', 'email', '"xp"', 'secret_user'];

async function postWithComments() {
  const db = makeDb();
  const post = await createPost('u1', input(), db.deps);
  const c1 = await createComment('u2', post.id, { content: '첫 댓글', parentId: null }, db.deps);
  const c2 = await createComment('u3', post.id, { content: '둘째 댓글', parentId: null }, db.deps);
  const reply = await createComment('u1', post.id, { content: '답글', parentId: c1.id }, db.deps);
  return { ...db, post, c1, c2, reply };
}

describe('도움돼요', () => {
  it('두 번 누르면 원래대로 돌아간다', async () => {
    const { deps, c1 } = await postWithComments();
    assert.deepEqual(await toggleHelpful('u3', c1.id, deps), { helpfulCount: 1, mine: true });
    assert.deepEqual(await toggleHelpful('u3', c1.id, deps), { helpfulCount: 0, mine: false });
  });

  it('여러 사람이 누르면 개수가 늘고 mine 은 내 것만 true', async () => {
    const { deps, c1 } = await postWithComments();
    await toggleHelpful('u3', c1.id, deps);
    assert.deepEqual(await toggleHelpful('u1', c1.id, deps), { helpfulCount: 2, mine: true });
  });

  it('본인 댓글은 400, 없는 댓글은 404 COMMENT_NOT_FOUND', async () => {
    const { state, deps, c1 } = await postWithComments();
    await assert.rejects(toggleHelpful('u2', c1.id, deps), badRequest);
    assert.equal(state.helpfuls.length, 0);
    await assert.rejects(toggleHelpful('u2', '00000000-0000-4000-8000-0000000000ff', deps), status(404, 'COMMENT_NOT_FOUND'));
  });

  it('댓글 목록에 helpfulCount, helpfulMine 이 최상위와 답글 모두에 붙는다', async () => {
    const { deps, post, c1, reply } = await postWithComments();
    await toggleHelpful('u3', c1.id, deps);
    await toggleHelpful('u3', reply.id, deps);
    await toggleHelpful('u2', reply.id, deps);
    const list = await listComments('u3', post.id, deps);
    const top = list.find((c) => c.id === c1.id)!;
    assert.equal(top.helpfulCount, 1);
    assert.equal(top.helpfulMine, true);
    assert.equal(top.replies[0].helpfulCount, 2);
    assert.equal(top.replies[0].helpfulMine, true);
    const other = (await listComments('u1', post.id, deps)).find((c) => c.id === c1.id)!;
    assert.equal(other.helpfulMine, false);
    // isAccepted 는 최상위에만 있다
    assert.ok('isAccepted' in top);
    assert.ok(!('isAccepted' in top.replies[0]));
  });
});

describe('채택', () => {
  it('글쓴이가 다른 사람의 최상위 댓글을 채택한다', async () => {
    const { state, deps, post, c1 } = await postWithComments();
    assert.deepEqual(await acceptComment('u1', post.id, c1.id, deps), { acceptedCommentId: c1.id });
    assert.equal(state.posts[0].accepted_comment_id, c1.id);
  });

  it('글쓴이가 아니면 404 POST_NOT_FOUND 이고 채택되지 않는다 (댓글 검증보다 먼저)', async () => {
    const { state, deps, post, c1 } = await postWithComments();
    await assert.rejects(acceptComment('u2', post.id, c1.id, deps), status(404, 'POST_NOT_FOUND'));
    await assert.rejects(acceptComment('u2', post.id, '00000000-0000-4000-8000-0000000000ff', deps), status(404, 'POST_NOT_FOUND'));
    await assert.rejects(acceptComment('u1', '00000000-0000-4000-8000-0000000000ff', c1.id, deps), status(404, 'POST_NOT_FOUND'));
    assert.equal(state.posts[0].accepted_comment_id, null);
  });

  it('글쓴이 본인의 댓글, 답글, 다른 글의 댓글, 없는 댓글은 400', async () => {
    const { state, deps, post, c1, reply } = await postWithComments();
    const own = await createComment('u1', post.id, { content: '내 댓글', parentId: null }, deps);
    const other = await createPost('u1', input({ title: '다른 글' }), deps);
    const otherComment = await createComment('u2', other.id, { content: '다른 글 댓글', parentId: null }, deps);
    await assert.rejects(acceptComment('u1', post.id, own.id, deps), badRequest);
    await assert.rejects(acceptComment('u1', post.id, reply.id, deps), badRequest);
    await assert.rejects(acceptComment('u1', post.id, otherComment.id, deps), badRequest);
    await assert.rejects(acceptComment('u1', post.id, '00000000-0000-4000-8000-0000000000ff', deps), badRequest);
    assert.equal(state.posts[0].accepted_comment_id, null);
    assert.ok(c1);
  });

  it('이미 채택된 댓글이 있으면 새 댓글로 교체한다', async () => {
    const { state, deps, post, c1, c2 } = await postWithComments();
    await acceptComment('u1', post.id, c1.id, deps);
    assert.deepEqual(await acceptComment('u1', post.id, c2.id, deps), { acceptedCommentId: c2.id });
    assert.equal(state.posts[0].accepted_comment_id, c2.id);
  });

  it('해제는 글쓴이만, 응답은 acceptedCommentId null', async () => {
    const { state, deps, post, c1 } = await postWithComments();
    await acceptComment('u1', post.id, c1.id, deps);
    await assert.rejects(unaccept('u2', post.id, deps), status(404, 'POST_NOT_FOUND'));
    assert.equal(state.posts[0].accepted_comment_id, c1.id);
    assert.deepEqual(await unaccept('u1', post.id, deps), { acceptedCommentId: null });
    assert.equal(state.posts[0].accepted_comment_id, null);
    await assert.rejects(unaccept('u1', '00000000-0000-4000-8000-0000000000ff', deps), status(404, 'POST_NOT_FOUND'));
  });

  it('채택된 댓글이 목록 맨 앞에 오고 나머지는 기존 순서를 유지한다', async () => {
    const { deps, post, c1, c2 } = await postWithComments();
    const c3 = await createComment('u3', post.id, { content: '셋째', parentId: null }, deps);
    assert.deepEqual((await listComments('u1', post.id, deps)).map((c) => c.id), [c1.id, c2.id, c3.id]);
    await acceptComment('u1', post.id, c2.id, deps);
    const list = await listComments('u1', post.id, deps);
    assert.deepEqual(list.map((c) => c.id), [c2.id, c1.id, c3.id]);
    assert.deepEqual(list.map((c) => c.isAccepted), [true, false, false]);
    // 채택 해제하면 원래 순서로
    await unaccept('u1', post.id, deps);
    assert.deepEqual((await listComments('u1', post.id, deps)).map((c) => c.id), [c1.id, c2.id, c3.id]);
  });

  it('채택된 댓글이 삭제되면 acceptedCommentId 가 null 이 된다', async () => {
    const { deps, post, c1 } = await postWithComments();
    await acceptComment('u1', post.id, c1.id, deps);
    assert.equal((await getPost('u1', post.id, deps)).acceptedCommentId, c1.id);
    await deleteComment('u2', c1.id, deps);
    assert.equal((await getPost('u1', post.id, deps)).acceptedCommentId, null);
    assert.equal((await listComments('u1', post.id, deps)).some((c) => c.isAccepted), false);
  });

  it('상세에 acceptedCommentId, bookmarked 가 있고 목록 item 에는 hasAccepted 만 추가된다', async () => {
    const { deps, post, c1 } = await postWithComments();
    const before = await getPost('u1', post.id, deps);
    assert.equal(before.acceptedCommentId, null);
    assert.equal(before.bookmarked, false);
    assert.equal((await listPosts('u1', { sort: 'latest', limit: 20 }, deps)).items[0].hasAccepted, false);
    await acceptComment('u1', post.id, c1.id, deps);
    const item = (await listPosts('u1', { sort: 'latest', limit: 20 }, deps)).items[0];
    assert.equal(item.hasAccepted, true);
    assert.ok(!('acceptedCommentId' in item) && !('bookmarked' in item));
  });
});

describe('저장한 글', () => {
  it('토글을 두 번 하면 원래대로, 상세의 bookmarked 가 따라간다', async () => {
    const { deps, post } = await postWithComments();
    assert.deepEqual(await toggleBookmark('u2', post.id, deps), { bookmarked: true });
    assert.equal((await getPost('u2', post.id, deps)).bookmarked, true);
    assert.equal((await getPost('u3', post.id, deps)).bookmarked, false);
    assert.deepEqual(await toggleBookmark('u2', post.id, deps), { bookmarked: false });
    assert.equal((await getPost('u2', post.id, deps)).bookmarked, false);
  });

  it('없는 글은 404 POST_NOT_FOUND', async () => {
    const { deps } = makeDb();
    await assert.rejects(toggleBookmark('u1', '00000000-0000-4000-8000-0000000000ff', deps), status(404, 'POST_NOT_FOUND'));
  });
});

describe('/me/saved cursor', () => {
  async function seedSaved(n: number) {
    const db = makeDb();
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push((await createPost('u1', input({ title: `글${i}` }), db.deps)).id);
    // 저장 순서: 글0, 글1, ... (나중에 저장한 것이 먼저 나온다)
    for (const id of ids) await toggleBookmark('u2', id, db.deps);
    return { ...db, ids };
  }

  it('저장한 시각 내림차순으로 나오고 item 은 목록 모양 + savedAt', async () => {
    const { deps, ids } = await seedSaved(3);
    const { items, nextCursor } = await listSaved('u2', { limit: 20 }, deps);
    assert.deepEqual(items.map((i) => i.id), [ids[2], ids[1], ids[0]]);
    assert.equal(nextCursor, null);
    assert.ok(items.every((i) => typeof i.savedAt === 'string' && !('content' in i)));
    assert.deepEqual(Object.keys(items[0]).sort(), ['author', 'category', 'commentCount', 'createdAt', 'hasAccepted', 'id', 'isMine', 'reactionPreview', 'savedAt', 'title']);
  });

  it('limit 경계: 딱 맞으면 nextCursor null, 하나 넘으면 cursor 로 이어진다 (중복과 누락 없음)', async () => {
    const { deps, ids } = await seedSaved(5);
    const exact = await listSaved('u2', { limit: 5 }, deps);
    assert.equal(exact.nextCursor, null);
    const seen: string[] = [];
    let cursor: ReturnType<typeof decodeCursor> | undefined;
    let pages = 0;
    for (;;) {
      const page = await listSaved('u2', { limit: 2, cursor: cursor ?? undefined }, deps);
      seen.push(...page.items.map((i) => i.id));
      pages += 1;
      if (!page.nextCursor) break;
      cursor = decodeCursor(page.nextCursor);
      assert.ok(cursor);
    }
    assert.equal(pages, 3);
    assert.deepEqual(seen, [...ids].reverse());
  });

  it('저장 시각이 같으면 post_id 내림차순이고 cursor 경계에서 중복, 누락이 없다', async () => {
    const { state, deps, ids } = await seedSaved(4);
    for (const b of state.bookmarks) b.created_at = '2026-12-14T00:00:10.000000+00:00';
    const first = await listSaved('u2', { limit: 3 }, deps);
    assert.deepEqual(first.items.map((i) => i.id), [ids[3], ids[2], ids[1]]);
    assert.ok(first.nextCursor);
    const second = await listSaved('u2', { limit: 3, cursor: decodeCursor(first.nextCursor)! }, deps);
    assert.deepEqual(second.items.map((i) => i.id), [ids[0]]);
    assert.equal(second.nextCursor, null);
  });

  it('남이 저장한 글은 보이지 않는다', async () => {
    const { deps } = await seedSaved(2);
    assert.deepEqual((await listSaved('u3', { limit: 20 }, deps)).items, []);
  });
});

describe('/me/posts, /me/comments cursor', () => {
  it('내가 쓴 글만 최신순으로, cursor 로 이어진다', async () => {
    const { deps } = makeDb();
    const mine: string[] = [];
    for (let i = 0; i < 4; i++) {
      mine.push((await createPost('u1', input({ title: `내글${i}` }), deps)).id);
      await createPost('u2', input({ title: `남글${i}` }), deps);
    }
    const first = await listMyPosts('u1', { limit: 3 }, deps);
    assert.deepEqual(first.items.map((i) => i.id), [mine[3], mine[2], mine[1]]);
    assert.ok(first.items.every((i) => i.isMine));
    const second = await listMyPosts('u1', { limit: 3, cursor: decodeCursor(first.nextCursor!)! }, deps);
    assert.deepEqual(second.items.map((i) => i.id), [mine[0]]);
    assert.equal(second.nextCursor, null);
  });

  it('내가 쓴 댓글(답글 포함)이 item 모양대로 나오고 cursor 로 이어진다', async () => {
    const { deps, post, c1, reply } = await postWithComments();
    await toggleHelpful('u3', reply.id, deps);
    const mine = await listMyComments('u1', { limit: 20 }, deps);
    assert.deepEqual(mine.items, [
      {
        id: reply.id,
        content: '답글',
        createdAt: mine.items[0].createdAt,
        parentId: c1.id,
        post: { id: post.id, title: '제목', category: 'work' },
        helpfulCount: 1,
      },
    ]);
    const u2 = await createComment('u2', post.id, { content: '세 번째', parentId: null }, deps);
    const page1 = await listMyComments('u2', { limit: 1 }, deps);
    assert.deepEqual(page1.items.map((i) => i.id), [u2.id]);
    const page2 = await listMyComments('u2', { limit: 1, cursor: decodeCursor(page1.nextCursor!)! }, deps);
    assert.deepEqual(page2.items.map((i) => i.id), [c1.id]);
    assert.equal(page2.nextCursor, null);
    assert.ok(Object.keys(page2.items[0]).sort().join() === 'content,createdAt,helpfulCount,id,parentId,post');
  });
});

describe('/me/summary', () => {
  it('글, 댓글, 채택된 내 댓글, 저장 수를 센다', async () => {
    const { deps, post, c1, c2 } = await postWithComments();
    const second = await createPost('u1', input({ title: '둘째' }), deps);
    await toggleBookmark('u1', post.id, deps);
    await toggleBookmark('u1', second.id, deps);
    await toggleBookmark('u2', post.id, deps);
    await acceptComment('u1', post.id, c1.id, deps);
    assert.deepEqual(await mySummary('u1', deps), { postCount: 2, commentCount: 1, acceptedCount: 0, savedCount: 2 });
    assert.deepEqual(await mySummary('u2', deps), { postCount: 0, commentCount: 1, acceptedCount: 1, savedCount: 1 });
    await acceptComment('u1', post.id, c2.id, deps);
    assert.equal((await mySummary('u2', deps)).acceptedCount, 0);
    assert.equal((await mySummary('u3', deps)).acceptedCount, 1);
  });
});

describe('작성자 정보 규칙', () => {
  it('새 응답에도 username, email, xp 가 없고 author 는 nickname, level 뿐이며 N+1 이 없다', async () => {
    const { state, deps, post, c1 } = await postWithComments();
    state.authors.set('u2', { name: '이두리', nickname: null, xp: null, username: 'secret_user', email: 'a@b.c' } as AuthorSource);
    await toggleHelpful('u3', c1.id, deps);
    await acceptComment('u1', post.id, c1.id, deps);
    await toggleBookmark('u3', post.id, deps);
    for (let i = 0; i < 3; i++) await createPost('u2', input(), deps);
    const before = state.authorCalls;
    const saved = await listSaved('u3', { limit: 20 }, deps);
    const mine = await listMyPosts('u2', { limit: 20 }, deps);
    assert.equal(state.authorCalls - before, 2, '목록마다 작성자 조회는 1번');
    const text = JSON.stringify([
      saved,
      mine,
      await listMyComments('u2', { limit: 20 }, deps),
      await listComments('u3', post.id, deps),
      await getPost('u3', post.id, deps),
      await mySummary('u2', deps),
    ]);
    for (const word of FORBIDDEN) assert.ok(!text.includes(word), word);
    assert.deepEqual(saved.items[0].author, { nickname: '하나', level: 2 });
  });
});

describe('검증', () => {
  it('validateAccept: commentId 는 uuid 여야 한다', () => {
    assert.equal(validateAccept({ commentId: '00000000-0000-4000-8000-000000000001' }), '00000000-0000-4000-8000-000000000001');
    for (const body of [undefined, null, [], {}, { commentId: 'abc' }, { commentId: 1 }]) assert.throws(() => validateAccept(body), badRequest);
  });

  it('validatePageQuery: limit 1~50(기본 20), cursor 는 서버가 만든 값만', () => {
    assert.deepEqual(validatePageQuery({}), { limit: 20 });
    assert.equal(validatePageQuery({ limit: '50' }).limit, 50);
    assert.equal(validatePageQuery({ limit: '1' }).limit, 1);
    for (const limit of ['0', '51', 'x', '', '1.5']) assert.throws(() => validatePageQuery({ limit }), badRequest);
    assert.throws(() => validatePageQuery({ cursor: 'abc' }), badRequest);
    assert.throws(() => validatePageQuery({ cursor: ['a'] }), badRequest);
  });
});
