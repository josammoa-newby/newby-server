import { AppError } from '../lib/AppError.js';
import { supabase } from '../lib/supabase.js';
import type { AuthorSource, ReactionRow } from '../services/communityView.js';

// 모든 쓰기와 삭제는 user_id 로 한정한다. (service role 이라 RLS 가 막아주지 않는다)

export interface PostRow {
  id: string;
  user_id: string;
  category: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
  // 채택된 댓글 id. 채택된 댓글이 지워지면 DB 가 null 로 되돌린다.
  accepted_comment_id: string | null;
}

// 목록용: 본문(content)은 가져오지 않는다. 댓글 수와 반응 행을 함께 읽는다.
export interface PostSummary {
  id: string;
  user_id: string;
  category: string;
  title: string;
  created_at: string;
  accepted_comment_id: string | null;
  commentCount: number;
  reactions: ReactionRow[];
}

export interface PostDetailRow extends PostRow {
  commentCount: number;
  reactions: ReactionRow[];
}

export interface CommentRow {
  id: string;
  post_id: string;
  user_id: string;
  parent_id: string | null;
  content: string;
  created_at: string;
  // 이 댓글에 도움돼요를 누른 사용자 id. 댓글 목록(listComments)에서만 채워진다.
  helpful_user_ids?: string[];
}

const POST_COLUMNS = 'id, user_id, category, title, content, created_at, updated_at, accepted_comment_id';
const COMMENT_COLUMNS = 'id, post_id, user_id, parent_id, content, created_at';
// posts 와 comments 사이에 관계가 둘(comments.post_id, posts.accepted_comment_id)이라 외래 키 이름으로 지정한다.
const EMBEDS = 'comments!comments_post_id_fkey(count), post_reactions(emoji, user_id, created_at)';
export const SUMMARY_SELECT = `id, user_id, category, title, created_at, accepted_comment_id, ${EMBEDS}`;
const DETAIL_SELECT = `${POST_COLUMNS}, ${EMBEDS}`;

interface Embeds {
  comments: { count: number }[] | null;
  post_reactions: ReactionRow[] | null;
}

function embeds(raw: Embeds): { commentCount: number; reactions: ReactionRow[] } {
  return { commentCount: raw.comments?.[0]?.count ?? 0, reactions: raw.post_reactions ?? [] };
}

export type RawSummary = Omit<PostSummary, 'commentCount' | 'reactions'> & Embeds;
type RawDetail = PostRow & Embeds;

export function toSummary(raw: RawSummary): PostSummary {
  const { comments: _c, post_reactions: _r, ...rest } = raw;
  return { ...rest, ...embeds(raw) };
}

function toDetail(raw: RawDetail): PostDetailRow {
  const { comments: _c, post_reactions: _r, ...rest } = raw;
  return { ...rest, ...embeds(raw) };
}

export async function listLatest(opts: {
  category?: string;
  // 지정하면 그 사용자가 쓴 글만 (내가 쓴 글)
  userId?: string;
  limit: number;
  cursor?: { createdAt: string; id: string };
}): Promise<PostSummary[]> {
  let query = supabase
    .from('posts')
    .select(SUMMARY_SELECT)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(opts.limit);
  if (opts.category) query = query.eq('category', opts.category);
  if (opts.userId) query = query.eq('user_id', opts.userId);
  // cursor 값은 검증기(decodeCursor)가 형식을 확인한 것만 들어온다.
  if (opts.cursor) {
    query = query.or(`created_at.lt.${opts.cursor.createdAt},and(created_at.eq.${opts.cursor.createdAt},id.lt.${opts.cursor.id})`);
  }
  const { data, error } = await query.returns<RawSummary[]>();
  if (error) throw error;
  return (data ?? []).map(toSummary);
}

export async function listSince(opts: { category?: string; since: string; limit: number }): Promise<PostSummary[]> {
  let query = supabase
    .from('posts')
    .select(SUMMARY_SELECT)
    .gte('created_at', opts.since)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(opts.limit);
  if (opts.category) query = query.eq('category', opts.category);
  const { data, error } = await query.returns<RawSummary[]>();
  if (error) throw error;
  return (data ?? []).map(toSummary);
}

export async function findDetail(id: string): Promise<PostDetailRow | null> {
  const { data, error } = await supabase.from('posts').select(DETAIL_SELECT).eq('id', id).maybeSingle<RawDetail>();
  if (error) throw error;
  return data ? toDetail(data) : null;
}

export async function postExists(id: string): Promise<boolean> {
  const { data, error } = await supabase.from('posts').select('id').eq('id', id).maybeSingle<{ id: string }>();
  if (error) throw error;
  return data !== null;
}

// 글이 있는지, 누구 글인지, 채택된 댓글이 무엇인지. (채택, 댓글 목록에서 쓴다)
export async function findPostMeta(
  id: string,
): Promise<{ id: string; user_id: string; accepted_comment_id: string | null } | null> {
  const { data, error } = await supabase
    .from('posts')
    .select('id, user_id, accepted_comment_id')
    .eq('id', id)
    .maybeSingle<{ id: string; user_id: string; accepted_comment_id: string | null }>();
  if (error) throw error;
  return data;
}

export async function isBookmarked(postId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('post_bookmarks')
    .select('post_id')
    .eq('post_id', postId)
    .eq('user_id', userId)
    .maybeSingle<{ post_id: string }>();
  if (error) throw error;
  return data !== null;
}

export async function insertPost(
  userId: string,
  input: { category: string; title: string; content: string },
): Promise<PostRow> {
  const { data, error } = await supabase
    .from('posts')
    .insert({ user_id: userId, ...input })
    .select(POST_COLUMNS)
    .single<PostRow>();
  if (error || !data) throw error ?? new Error('Post insert returned no row');
  return data;
}

// 내 글이 아니면 null. updated_at 은 DB 트리거가 갱신한다.
export async function updateOwned(
  userId: string,
  id: string,
  patch: { category?: string; title?: string; content?: string },
): Promise<PostRow | null> {
  const { data, error } = await supabase
    .from('posts')
    .update(patch)
    .eq('id', id)
    .eq('user_id', userId)
    .select(POST_COLUMNS)
    .maybeSingle<PostRow>();
  if (error) throw error;
  return data;
}

export async function deleteOwned(userId: string, id: string): Promise<boolean> {
  const { data, error } = await supabase.from('posts').delete().eq('id', id).eq('user_id', userId).select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

// 이미 있으면 지우고, 없으면 추가한다. 추가했으면 true.
export async function toggleReaction(postId: string, userId: string, emoji: string): Promise<boolean> {
  const removed = await supabase
    .from('post_reactions')
    .delete()
    .eq('post_id', postId)
    .eq('user_id', userId)
    .eq('emoji', emoji)
    .select('emoji');
  if (removed.error) throw removed.error;
  if ((removed.data?.length ?? 0) > 0) return false;

  // 동시에 같은 토글이 오면 복합 pk 충돌이 나므로 무시한다. (이미 추가된 것으로 본다)
  const { error } = await supabase
    .from('post_reactions')
    .upsert({ post_id: postId, user_id: userId, emoji }, { onConflict: 'post_id,user_id,emoji', ignoreDuplicates: true });
  if (error) throw error;
  return true;
}

export async function listReactions(postId: string): Promise<ReactionRow[]> {
  const { data, error } = await supabase
    .from('post_reactions')
    .select('emoji, user_id, created_at')
    .eq('post_id', postId)
    .returns<ReactionRow[]>();
  if (error) throw error;
  return data ?? [];
}

// 도움돼요를 누른 사용자 id 도 임베드로 함께 읽는다. (댓글마다 따로 묻지 않는다)
export async function listComments(postId: string, limit: number): Promise<CommentRow[]> {
  const { data, error } = await supabase
    .from('comments')
    .select(`${COMMENT_COLUMNS}, comment_helpfuls(user_id)`)
    .eq('post_id', postId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit)
    .returns<(CommentRow & { comment_helpfuls: { user_id: string }[] | null })[]>();
  if (error) throw error;
  return (data ?? []).map(({ comment_helpfuls, ...row }) => ({
    ...row,
    helpful_user_ids: (comment_helpfuls ?? []).map((h) => h.user_id),
  }));
}

export async function findComment(id: string): Promise<CommentRow | null> {
  const { data, error } = await supabase.from('comments').select(COMMENT_COLUMNS).eq('id', id).maybeSingle<CommentRow>();
  if (error) throw error;
  return data;
}

export async function insertComment(input: {
  postId: string;
  userId: string;
  parentId: string | null;
  content: string;
}): Promise<CommentRow> {
  const { data, error } = await supabase
    .from('comments')
    .insert({ post_id: input.postId, user_id: input.userId, parent_id: input.parentId, content: input.content })
    .select(COMMENT_COLUMNS)
    .single<CommentRow>();
  if (error) {
    // DB 트리거(1단계 답글 규칙)나 외래 키에 걸린 경우. 서버 검증 뒤에 글/부모가 사라지거나 규칙을 우회한 경우다.
    if (error.code === '23514' || error.code === '23503') {
      throw new AppError(400, 'VALIDATION_ERROR', '답글을 달 수 없는 댓글이에요.');
    }
    throw error;
  }
  if (!data) throw new Error('Comment insert returned no row');
  return data;
}

export async function deleteCommentOwned(userId: string, id: string): Promise<boolean> {
  const { data, error } = await supabase.from('comments').delete().eq('id', id).eq('user_id', userId).select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

// 작성자 이름과 경험치를 한 번에 읽는다. (N+1 방지: 프로필 1번, user_stats 1번)
// user_stats 행이 없으면 xp 는 null 이다. username, email 은 읽지 않는다.
export async function findAuthors(userIds: readonly string[]): Promise<Map<string, AuthorSource>> {
  const ids = [...new Set(userIds)];
  const result = new Map<string, AuthorSource>();
  if (ids.length === 0) return result;

  const [profiles, stats] = await Promise.all([
    supabase.from('profiles').select('id, name, nickname').in('id', ids).returns<{ id: string; name: string; nickname: string | null }[]>(),
    supabase.from('user_stats').select('user_id, xp').in('user_id', ids).returns<{ user_id: string; xp: number }[]>(),
  ]);
  if (profiles.error) throw profiles.error;
  if (stats.error) throw stats.error;

  const xpByUser = new Map((stats.data ?? []).map((row) => [row.user_id, row.xp]));
  for (const p of profiles.data ?? []) {
    result.set(p.id, { name: p.name, nickname: p.nickname, xp: xpByUser.get(p.id) ?? null });
  }
  return result;
}
