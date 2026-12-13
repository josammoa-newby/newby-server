import { AppError } from '../lib/AppError.js';
import { supabase } from '../lib/supabase.js';
import { SUMMARY_SELECT, toSummary } from './communityRepository.js';
import type { PostSummary, RawSummary } from './communityRepository.js';

// 도움돼요, 저장, 채택, 내 활동. 모든 쓰기는 user_id 로 한정한다. (service role 이라 RLS 가 막아주지 않는다)

// 이미 있으면 지우고, 없으면 추가한다. 추가했으면 true. (post_reactions 토글과 같은 방식)
export async function toggleHelpful(commentId: string, userId: string): Promise<boolean> {
  const removed = await supabase
    .from('comment_helpfuls')
    .delete()
    .eq('comment_id', commentId)
    .eq('user_id', userId)
    .select('comment_id');
  if (removed.error) throw removed.error;
  if ((removed.data?.length ?? 0) > 0) return false;

  const { error } = await supabase
    .from('comment_helpfuls')
    .upsert({ comment_id: commentId, user_id: userId }, { onConflict: 'comment_id,user_id', ignoreDuplicates: true });
  if (error) {
    // DB 트리거(본인 댓글 금지)나 외래 키(그 사이 댓글이 삭제됨)에 걸린 경우
    if (error.code === '23514' || error.code === '23503') {
      throw new AppError(400, 'VALIDATION_ERROR', '이 댓글에는 도움돼요를 누를 수 없어요.');
    }
    throw error;
  }
  return true;
}

export async function helpfulState(commentId: string, viewerId: string): Promise<{ count: number; mine: boolean }> {
  const [total, mine] = await Promise.all([
    supabase.from('comment_helpfuls').select('comment_id', { count: 'exact', head: true }).eq('comment_id', commentId),
    supabase
      .from('comment_helpfuls')
      .select('comment_id')
      .eq('comment_id', commentId)
      .eq('user_id', viewerId)
      .maybeSingle<{ comment_id: string }>(),
  ]);
  if (total.error) throw total.error;
  if (mine.error) throw mine.error;
  return { count: total.count ?? 0, mine: mine.data !== null };
}

export async function toggleBookmark(postId: string, userId: string): Promise<boolean> {
  const removed = await supabase.from('post_bookmarks').delete().eq('post_id', postId).eq('user_id', userId).select('post_id');
  if (removed.error) throw removed.error;
  if ((removed.data?.length ?? 0) > 0) return false;

  const { error } = await supabase
    .from('post_bookmarks')
    .upsert({ post_id: postId, user_id: userId }, { onConflict: 'post_id,user_id', ignoreDuplicates: true });
  if (error) {
    // 그 사이 글이 삭제된 경우
    if (error.code === '23503') throw new AppError(404, 'POST_NOT_FOUND', '글을 찾을 수 없습니다.');
    throw error;
  }
  return true;
}

// 내 글이 아니면 false. commentId 가 null 이면 채택 해제.
// DB 트리거(채택 규칙)에 걸리면 400 으로 바꾼다. 서버 검증 뒤에 댓글이 사라졌거나 규칙을 우회한 경우다.
export async function setAccepted(postId: string, ownerId: string, commentId: string | null): Promise<boolean> {
  const { data, error } = await supabase
    .from('posts')
    .update({ accepted_comment_id: commentId })
    .eq('id', postId)
    .eq('user_id', ownerId)
    .select('id');
  if (error) {
    if (error.code === '23514' || error.code === '23503') {
      throw new AppError(400, 'VALIDATION_ERROR', '채택할 수 없는 댓글이에요.');
    }
    throw error;
  }
  return (data?.length ?? 0) > 0;
}

export interface SavedRow {
  saved_at: string;
  post: PostSummary;
}

interface RawSaved {
  created_at: string;
  post_id: string;
  posts: RawSummary;
}

// 저장한 시각 내림차순, 같으면 post_id 내림차순. cursor 값은 검증기(decodeCursor)가 형식을 확인한 것만 들어온다.
export async function listSaved(opts: {
  userId: string;
  limit: number;
  cursor?: { createdAt: string; id: string };
}): Promise<SavedRow[]> {
  let query = supabase
    .from('post_bookmarks')
    .select(`created_at, post_id, posts!inner(${SUMMARY_SELECT})`)
    .eq('user_id', opts.userId)
    .order('created_at', { ascending: false })
    .order('post_id', { ascending: false })
    .limit(opts.limit);
  if (opts.cursor) {
    query = query.or(`created_at.lt.${opts.cursor.createdAt},and(created_at.eq.${opts.cursor.createdAt},post_id.lt.${opts.cursor.id})`);
  }
  const { data, error } = await query.returns<RawSaved[]>();
  if (error) throw error;
  return (data ?? []).map((row) => ({ saved_at: row.created_at, post: toSummary(row.posts) }));
}

export interface MyCommentRow {
  id: string;
  content: string;
  created_at: string;
  parent_id: string | null;
  post: { id: string; title: string; category: string };
  helpfulCount: number;
}

interface RawMyComment {
  id: string;
  content: string;
  created_at: string;
  parent_id: string | null;
  posts: { id: string; title: string; category: string };
  comment_helpfuls: { count: number }[] | null;
}

export async function listMyComments(opts: {
  userId: string;
  limit: number;
  cursor?: { createdAt: string; id: string };
}): Promise<MyCommentRow[]> {
  let query = supabase
    .from('comments')
    // comments.post_id 관계를 이름으로 지정한다. (posts.accepted_comment_id 와 구분)
    .select('id, content, created_at, parent_id, posts!comments_post_id_fkey!inner(id, title, category), comment_helpfuls(count)')
    .eq('user_id', opts.userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(opts.limit);
  if (opts.cursor) {
    query = query.or(`created_at.lt.${opts.cursor.createdAt},and(created_at.eq.${opts.cursor.createdAt},id.lt.${opts.cursor.id})`);
  }
  const { data, error } = await query.returns<RawMyComment[]>();
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    content: row.content,
    created_at: row.created_at,
    parent_id: row.parent_id,
    post: row.posts,
    helpfulCount: row.comment_helpfuls?.[0]?.count ?? 0,
  }));
}

export interface MySummary {
  postCount: number;
  commentCount: number;
  acceptedCount: number;
  savedCount: number;
}

// 한 번의 RPC 호출. (011_community_extras.sql 의 community_my_summary)
export async function mySummary(userId: string): Promise<MySummary> {
  const { data, error } = await supabase.rpc('community_my_summary', { p_user_id: userId });
  if (error) throw error;
  const raw = (data ?? {}) as Partial<MySummary>;
  return {
    postCount: Number(raw.postCount ?? 0),
    commentCount: Number(raw.commentCount ?? 0),
    acceptedCount: Number(raw.acceptedCount ?? 0),
    savedCount: Number(raw.savedCount ?? 0),
  };
}
