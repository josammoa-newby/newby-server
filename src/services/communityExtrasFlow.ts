// 커뮤니티 2차 흐름: 도움돼요, 저장, 채택, 내 활동. DB 접근은 deps 로 주입받아 목으로 테스트한다.
import { AppError } from '../lib/AppError.js';
import type { CommentRow, PostSummary } from '../repositories/communityRepository.js';
import type { MyCommentRow, MySummary, SavedRow } from '../repositories/communityExtrasRepository.js';
import { toListItems } from './communityFlow.js';
import type { CommunityDeps, PostListItem } from './communityFlow.js';
import type { PageQuery } from './communityExtrasValidation.js';
import { encodeCursor } from './communityView.js';

export interface ExtrasDeps extends Pick<CommunityDeps, 'listLatest' | 'findAuthors' | 'postExists' | 'findPostMeta'> {
  findComment(id: string): Promise<CommentRow | null>;
  toggleHelpful(commentId: string, userId: string): Promise<boolean>;
  helpfulState(commentId: string, viewerId: string): Promise<{ count: number; mine: boolean }>;
  toggleBookmark(postId: string, userId: string): Promise<boolean>;
  setAccepted(postId: string, ownerId: string, commentId: string | null): Promise<boolean>;
  listSaved(opts: { userId: string; limit: number; cursor?: { createdAt: string; id: string } }): Promise<SavedRow[]>;
  listMyComments(opts: { userId: string; limit: number; cursor?: { createdAt: string; id: string } }): Promise<MyCommentRow[]>;
  mySummary(userId: string): Promise<MySummary>;
}

const postNotFound = () => new AppError(404, 'POST_NOT_FOUND', '글을 찾을 수 없습니다.');
const commentNotFound = () => new AppError(404, 'COMMENT_NOT_FOUND', '댓글을 찾을 수 없습니다.');
const invalid = (message: string) => new AppError(400, 'VALIDATION_ERROR', message);

// ---- 도움돼요 -----------------------------------------------------------

// 토글. 본인 댓글이면 400, 없는 댓글이면 404.
export async function toggleHelpful(
  viewerId: string,
  commentId: string,
  deps: ExtrasDeps,
): Promise<{ helpfulCount: number; mine: boolean }> {
  const comment = await deps.findComment(commentId);
  if (!comment) throw commentNotFound();
  if (comment.user_id === viewerId) throw invalid('내 댓글에는 도움돼요를 누를 수 없어요.');
  await deps.toggleHelpful(commentId, viewerId);
  const state = await deps.helpfulState(commentId, viewerId);
  return { helpfulCount: state.count, mine: state.mine };
}

// ---- 채택 ---------------------------------------------------------------

// 글쓴이만(아니면 없는 글과 같은 404). 댓글은 그 글의 최상위 댓글이어야 하고 글쓴이의 댓글이면 안 된다.
// 이미 채택된 댓글이 있으면 새 댓글로 교체한다. (DB 트리거도 같은 규칙으로 막는다)
export async function acceptComment(
  viewerId: string,
  postId: string,
  commentId: string,
  deps: ExtrasDeps,
): Promise<{ acceptedCommentId: string }> {
  const post = await deps.findPostMeta(postId);
  if (!post || post.user_id !== viewerId) throw postNotFound();

  const comment = await deps.findComment(commentId);
  if (!comment || comment.post_id !== postId) throw invalid('채택할 댓글을 찾을 수 없어요.');
  if (comment.parent_id !== null) throw invalid('답글은 채택할 수 없어요.');
  if (comment.user_id === viewerId) throw invalid('내 댓글은 채택할 수 없어요.');

  if (!(await deps.setAccepted(postId, viewerId, commentId))) throw postNotFound();
  return { acceptedCommentId: commentId };
}

export async function unaccept(viewerId: string, postId: string, deps: ExtrasDeps): Promise<{ acceptedCommentId: null }> {
  if (!(await deps.setAccepted(postId, viewerId, null))) throw postNotFound();
  return { acceptedCommentId: null };
}

// ---- 저장한 글 ----------------------------------------------------------

export async function toggleBookmark(viewerId: string, postId: string, deps: ExtrasDeps): Promise<{ bookmarked: boolean }> {
  if (!(await deps.postExists(postId))) throw postNotFound();
  return { bookmarked: await deps.toggleBookmark(postId, viewerId) };
}

// ---- 내 활동 ------------------------------------------------------------

export type SavedItem = PostListItem & { savedAt: string };

export async function listSaved(
  viewerId: string,
  query: PageQuery,
  deps: ExtrasDeps,
): Promise<{ items: SavedItem[]; nextCursor: string | null }> {
  const rows = await deps.listSaved({ userId: viewerId, limit: query.limit + 1, cursor: query.cursor });
  const page = rows.slice(0, query.limit);
  // cursor 는 저장한 시각과 post_id 다. (같은 시각이면 post_id 내림차순)
  const nextCursor =
    rows.length > query.limit ? encodeCursor({ createdAt: page[page.length - 1].saved_at, id: page[page.length - 1].post.id }) : null;
  const listItems = await toListItems(viewerId, page.map((r) => r.post as PostSummary), deps);
  return { items: listItems.map((item, i) => ({ ...item, savedAt: page[i].saved_at })), nextCursor };
}

export async function listMyPosts(
  viewerId: string,
  query: PageQuery,
  deps: ExtrasDeps,
): Promise<{ items: PostListItem[]; nextCursor: string | null }> {
  const rows = await deps.listLatest({ userId: viewerId, limit: query.limit + 1, cursor: query.cursor });
  const page = rows.slice(0, query.limit);
  const nextCursor = rows.length > query.limit ? encodeCursor({ createdAt: page[page.length - 1].created_at, id: page[page.length - 1].id }) : null;
  return { items: await toListItems(viewerId, page, deps), nextCursor };
}

export interface MyCommentItem {
  id: string;
  content: string;
  createdAt: string;
  parentId: string | null;
  post: { id: string; title: string; category: string };
  helpfulCount: number;
}

export async function listMyComments(
  viewerId: string,
  query: PageQuery,
  deps: ExtrasDeps,
): Promise<{ items: MyCommentItem[]; nextCursor: string | null }> {
  const rows = await deps.listMyComments({ userId: viewerId, limit: query.limit + 1, cursor: query.cursor });
  const page = rows.slice(0, query.limit);
  const nextCursor = rows.length > query.limit ? encodeCursor({ createdAt: page[page.length - 1].created_at, id: page[page.length - 1].id }) : null;
  return {
    items: page.map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.created_at,
      parentId: row.parent_id,
      post: { id: row.post.id, title: row.post.title, category: row.post.category },
      helpfulCount: row.helpfulCount,
    })),
    nextCursor,
  };
}

export function mySummary(viewerId: string, deps: ExtrasDeps): Promise<MySummary> {
  return deps.mySummary(viewerId);
}
