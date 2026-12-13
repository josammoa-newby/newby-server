// 커뮤니티 흐름. DB 접근은 deps 로 주입받아 목으로 테스트할 수 있다. (supabase 를 직접 import 하지 않는다)
import { AppError } from '../lib/AppError.js';
import type { CommentRow, PostDetailRow, PostRow, PostSummary } from '../repositories/communityRepository.js';
import {
  MAX_COMMENTS_PER_REQUEST,
  POPULAR_CANDIDATE_LIMIT,
  POPULAR_DAYS,
  POPULAR_LIMIT,
} from './communityConstants.js';
import type { PostCategory } from './communityConstants.js';
import type { CommentCreateInput, PostCreateInput, PostListQuery, PostPatchInput } from './communityValidation.js';
import {
  displayName,
  encodeCursor,
  groupComments,
  previewReactions,
  rankPopular,
  summarizeReactions,
  toAuthor,
  UNKNOWN_AUTHOR,
} from './communityView.js';
import type { Author, AuthorSource, ReactionCount, ReactionRow } from './communityView.js';

export interface CommunityDeps {
  listLatest(opts: {
    category?: string;
    userId?: string;
    limit: number;
    cursor?: { createdAt: string; id: string };
  }): Promise<PostSummary[]>;
  listSince(opts: { category?: string; since: string; limit: number }): Promise<PostSummary[]>;
  findDetail(id: string): Promise<PostDetailRow | null>;
  postExists(id: string): Promise<boolean>;
  findPostMeta(id: string): Promise<{ id: string; user_id: string; accepted_comment_id: string | null } | null>;
  isBookmarked(postId: string, userId: string): Promise<boolean>;
  insertPost(userId: string, input: PostCreateInput): Promise<PostRow>;
  updateOwned(userId: string, id: string, patch: PostPatchInput): Promise<PostRow | null>;
  deleteOwned(userId: string, id: string): Promise<boolean>;
  toggleReaction(postId: string, userId: string, emoji: string): Promise<boolean>;
  listReactions(postId: string): Promise<ReactionRow[]>;
  listComments(postId: string, limit: number): Promise<CommentRow[]>;
  findComment(id: string): Promise<CommentRow | null>;
  insertComment(input: { postId: string; userId: string; parentId: string | null; content: string }): Promise<CommentRow>;
  deleteCommentOwned(userId: string, id: string): Promise<boolean>;
  findAuthors(userIds: readonly string[]): Promise<Map<string, AuthorSource>>;
  now(): Date;
}

const postNotFound = () => new AppError(404, 'POST_NOT_FOUND', '글을 찾을 수 없습니다.');
const commentNotFound = () => new AppError(404, 'COMMENT_NOT_FOUND', '댓글을 찾을 수 없습니다.');

function authorOf(authors: Map<string, AuthorSource>, userId: string): Author {
  const source = authors.get(userId);
  return source ? toAuthor(source) : UNKNOWN_AUTHOR;
}

export interface PostListItem {
  id: string;
  category: string;
  title: string;
  createdAt: string;
  author: Author;
  commentCount: number;
  reactionPreview: { emojis: string[]; reactorCount: number; lastReactor: string | null };
  isMine: boolean;
  hasAccepted: boolean;
}

export interface PostDetail {
  id: string;
  category: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  author: Author;
  commentCount: number;
  reactions: ReactionCount[];
  isMine: boolean;
  acceptedCommentId: string | null;
  bookmarked: boolean;
}

// 목록 item 모양으로 바꾼다. 작성자와 마지막 반응자 이름은 한 번에 읽는다. (내 글, 저장한 글 목록도 같이 쓴다)
export async function toListItems(
  viewerId: string,
  page: readonly PostSummary[],
  deps: Pick<CommunityDeps, 'findAuthors'>,
): Promise<PostListItem[]> {
  const previews = page.map((post) => previewReactions(post.reactions));
  const authors = await deps.findAuthors([
    ...page.map((p) => p.user_id),
    ...previews.flatMap((p) => (p.lastReactorId ? [p.lastReactorId] : [])),
  ]);

  return page.map((post, i) => {
    const preview = previews[i];
    const reactor = preview.lastReactorId ? authors.get(preview.lastReactorId) : undefined;
    return {
      id: post.id,
      category: post.category,
      title: post.title,
      createdAt: post.created_at,
      author: authorOf(authors, post.user_id),
      commentCount: post.commentCount,
      reactionPreview: {
        emojis: preview.emojis,
        reactorCount: preview.reactorCount,
        lastReactor: reactor ? displayName(reactor) : null,
      },
      isMine: post.user_id === viewerId,
      hasAccepted: post.accepted_comment_id !== null,
    };
  });
}

export async function listPosts(
  viewerId: string,
  query: PostListQuery,
  deps: CommunityDeps,
): Promise<{ items: PostListItem[]; nextCursor: string | null }> {
  let page: PostSummary[];
  let nextCursor: string | null = null;

  if (query.sort === 'popular') {
    // 최근 POPULAR_DAYS 일 글 중 점수 상위 POPULAR_LIMIT 개. limit 과 cursor 는 쓰지 않고, 다음 페이지는 없다.
    const now = deps.now();
    const candidates = await deps.listSince({
      category: query.category,
      since: new Date(now.getTime() - POPULAR_DAYS * 86_400_000).toISOString(),
      limit: POPULAR_CANDIDATE_LIMIT,
    });
    page = rankPopular(
      candidates.map((p) => ({ ...p, reactionCount: p.reactions.length })),
      now,
    ).slice(0, POPULAR_LIMIT);
  } else {
    const rows = await deps.listLatest({ category: query.category, limit: query.limit + 1, cursor: query.cursor });
    page = rows.slice(0, query.limit);
    if (rows.length > query.limit) {
      const last = page[page.length - 1];
      nextCursor = encodeCursor({ createdAt: last.created_at, id: last.id });
    }
  }

  const items = await toListItems(viewerId, page, deps);
  return { items, nextCursor };
}

async function detailOf(
  viewerId: string,
  row: PostDetailRow,
  bookmarked: boolean,
  deps: CommunityDeps,
): Promise<PostDetail> {
  const authors = await deps.findAuthors([row.user_id]);
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: authorOf(authors, row.user_id),
    commentCount: row.commentCount,
    reactions: summarizeReactions(row.reactions, viewerId),
    isMine: row.user_id === viewerId,
    acceptedCommentId: row.accepted_comment_id,
    bookmarked,
  };
}

export async function getPost(viewerId: string, id: string, deps: CommunityDeps): Promise<PostDetail> {
  const row = await deps.findDetail(id);
  if (!row) throw postNotFound();
  return detailOf(viewerId, row, await deps.isBookmarked(id, viewerId), deps);
}

export async function createPost(viewerId: string, input: PostCreateInput, deps: CommunityDeps): Promise<PostDetail> {
  const row = await deps.insertPost(viewerId, input);
  return detailOf(viewerId, { ...row, commentCount: 0, reactions: [] }, false, deps);
}

// 남의 글은 없는 글과 똑같이 404 로 처리한다. (존재를 숨김)
export async function updatePost(
  viewerId: string,
  id: string,
  patch: PostPatchInput,
  deps: CommunityDeps,
): Promise<PostDetail> {
  const updated = await deps.updateOwned(viewerId, id, patch);
  if (!updated) throw postNotFound();
  const row = await deps.findDetail(id);
  if (!row) throw postNotFound();
  return detailOf(viewerId, row, await deps.isBookmarked(id, viewerId), deps);
}

export async function deletePost(viewerId: string, id: string, deps: CommunityDeps): Promise<{ id: string }> {
  if (!(await deps.deleteOwned(viewerId, id))) throw postNotFound();
  return { id };
}

// 이미 있으면 제거, 없으면 추가. 갱신된 반응 목록을 돌려준다.
export async function toggleReaction(
  viewerId: string,
  postId: string,
  emoji: string,
  deps: CommunityDeps,
): Promise<ReactionCount[]> {
  if (!(await deps.postExists(postId))) throw postNotFound();
  await deps.toggleReaction(postId, viewerId, emoji);
  return summarizeReactions(await deps.listReactions(postId), viewerId);
}

export interface CommentItem {
  id: string;
  parentId: string | null;
  content: string;
  createdAt: string;
  author: Author;
  isMine: boolean;
  helpfulCount: number;
  helpfulMine: boolean;
}

export interface TopComment extends CommentItem {
  replyCount: number;
  replies: CommentItem[];
  isAccepted: boolean;
}

function toItem(row: CommentRow, viewerId: string, authors: Map<string, AuthorSource>): CommentItem {
  return {
    id: row.id,
    parentId: row.parent_id,
    content: row.content,
    createdAt: row.created_at,
    author: authorOf(authors, row.user_id),
    isMine: row.user_id === viewerId,
    helpfulCount: row.helpful_user_ids?.length ?? 0,
    helpfulMine: row.helpful_user_ids?.includes(viewerId) ?? false,
  };
}

// 채택된 댓글이 맨 앞, 나머지는 기존 순서(created_at 오름차순)를 유지한다.
export async function listComments(viewerId: string, postId: string, deps: CommunityDeps): Promise<TopComment[]> {
  const post = await deps.findPostMeta(postId);
  if (!post) throw postNotFound();
  const rows = await deps.listComments(postId, MAX_COMMENTS_PER_REQUEST);
  const authors = await deps.findAuthors(rows.map((r) => r.user_id));
  const tops = groupComments(rows).map(({ comment, replies }) => ({
    ...toItem(comment, viewerId, authors),
    replyCount: replies.length,
    replies: replies.map((r) => toItem(r, viewerId, authors)),
    isAccepted: comment.id === post.accepted_comment_id,
  }));
  return [...tops.filter((c) => c.isAccepted), ...tops.filter((c) => !c.isAccepted)];
}

// 답글은 1단계만: 부모가 있어야 하고, 같은 글의 최상위 댓글이어야 한다. (DB 트리거도 같은 규칙으로 막는다)
export async function createComment(
  viewerId: string,
  postId: string,
  input: CommentCreateInput,
  deps: CommunityDeps,
): Promise<TopComment | CommentItem> {
  if (!(await deps.postExists(postId))) throw postNotFound();

  if (input.parentId !== null) {
    const parent = await deps.findComment(input.parentId);
    if (!parent || parent.post_id !== postId) {
      throw new AppError(400, 'VALIDATION_ERROR', '답글을 달 댓글을 찾을 수 없어요.');
    }
    if (parent.parent_id !== null) {
      throw new AppError(400, 'VALIDATION_ERROR', '답글에는 다시 답글을 달 수 없어요.');
    }
  }

  const row = await deps.insertComment({ postId, userId: viewerId, parentId: input.parentId, content: input.content });
  const authors = await deps.findAuthors([viewerId]);
  const item = toItem(row, viewerId, authors);
  return row.parent_id === null ? { ...item, replyCount: 0, replies: [], isAccepted: false } : item;
}

export async function deleteComment(viewerId: string, id: string, deps: CommunityDeps): Promise<{ id: string }> {
  if (!(await deps.deleteCommentOwned(viewerId, id))) throw commentNotFound();
  return { id };
}

export type { PostCategory };
