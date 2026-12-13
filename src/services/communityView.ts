// 커뮤니티 응답을 만드는 순수 함수. DB 를 쓰지 않는다. (테스트하기 쉽게)
import { ALLOWED_EMOJIS, POPULAR_COMMENT_WEIGHT, POPULAR_DAYS, POPULAR_LIMIT, REACTION_PREVIEW_COUNT } from './communityConstants.js';
import { levelFor } from './progress.js';

// ---- 작성자 -------------------------------------------------------------

export interface AuthorSource {
  name: string;
  nickname: string | null;
  // user_stats 행이 없으면 null
  xp: number | null;
}

export interface Author {
  nickname: string;
  level: number;
}

// 커뮤니티에서 보여줄 이름: 닉네임이 있으면 닉네임, 없으면 이름. username, email 은 쓰지 않는다.
export function displayName(source: { name: string; nickname: string | null }): string {
  const nickname = source.nickname?.trim();
  return nickname ? nickname : source.name;
}

// level 은 xp 로 계산한다. user_stats 행이 없으면 xp 0 이라 Lv.1 이다. xp 숫자는 내보내지 않는다.
export function toAuthor(source: AuthorSource): Author {
  return { nickname: displayName(source), level: levelFor(source.xp ?? 0).level };
}

// 프로필이 사라진 경우(이론상 없음)를 위한 대체 값
export const UNKNOWN_AUTHOR: Author = { nickname: '알 수 없음', level: 1 };

// ---- 반응 ---------------------------------------------------------------

export interface ReactionRow {
  emoji: string;
  user_id: string;
  created_at: string;
}

export interface ReactionCount {
  emoji: string;
  count: number;
  mine: boolean;
}

function emojiOrder(emoji: string): number {
  const index = (ALLOWED_EMOJIS as readonly string[]).indexOf(emoji);
  return index === -1 ? ALLOWED_EMOJIS.length : index;
}

// 이모지별 개수, 많은 순. 같으면 허용 목록 순서.
export function summarizeReactions(rows: readonly ReactionRow[], viewerId: string): ReactionCount[] {
  const map = new Map<string, ReactionCount>();
  for (const row of rows) {
    const entry = map.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false };
    entry.count += 1;
    if (row.user_id === viewerId) entry.mine = true;
    map.set(row.emoji, entry);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || emojiOrder(a.emoji) - emojiOrder(b.emoji));
}

export interface ReactionPreview {
  emojis: string[];
  reactorCount: number;
  // 가장 최근에 반응한 사용자 id. 이름으로 바꾸는 것은 호출한 쪽이 한다.
  lastReactorId: string | null;
}

export function previewReactions(rows: readonly ReactionRow[]): ReactionPreview {
  const emojis = summarizeReactions(rows, '').slice(0, REACTION_PREVIEW_COUNT).map((r) => r.emoji);
  const reactors = new Set(rows.map((r) => r.user_id));
  let last: ReactionRow | null = null;
  for (const row of rows) {
    if (!last || row.created_at > last.created_at) last = row;
  }
  return { emojis, reactorCount: reactors.size, lastReactorId: last ? last.user_id : null };
}

// ---- 인기 점수 ----------------------------------------------------------

export interface PopularCandidate {
  id: string;
  created_at: string;
  commentCount: number;
  reactionCount: number;
}

export function popularScore(c: { commentCount: number; reactionCount: number }): number {
  return c.reactionCount + c.commentCount * POPULAR_COMMENT_WEIGHT;
}

// 최근 POPULAR_DAYS 일 글만, 점수 내림차순, 같으면 최신순(created_at, id 내림차순). 상위 POPULAR_LIMIT 개.
export function rankPopular<T extends PopularCandidate>(items: readonly T[], now: Date): T[] {
  const since = now.getTime() - POPULAR_DAYS * 86_400_000;
  return items
    .filter((item) => new Date(item.created_at).getTime() >= since)
    .sort((a, b) => {
      const diff = popularScore(b) - popularScore(a);
      if (diff !== 0) return diff;
      if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    })
    .slice(0, POPULAR_LIMIT);
}

// ---- cursor -------------------------------------------------------------

export interface PostCursor {
  createdAt: string;
  id: string;
}

// PostgREST 필터에 그대로 들어가므로 형식을 엄격히 검사한다. (쉼표, 괄호 같은 문자가 섞이면 필터가 깨진다)
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 불투명 문자열. 클라이언트는 내용을 해석하지 말고 그대로 돌려보낸다.
export function encodeCursor(cursor: PostCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt, cursor.id]), 'utf8').toString('base64url');
}

export function decodeCursor(value: string): PostCursor | null {
  if (!value || value.length > 200 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [createdAt, id] = parsed;
    if (typeof createdAt !== 'string' || typeof id !== 'string') return null;
    if (!TIMESTAMP_PATTERN.test(createdAt) || Number.isNaN(Date.parse(createdAt)) || !UUID_PATTERN.test(id)) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

// ---- 댓글 트리 ----------------------------------------------------------

export interface CommentLike {
  id: string;
  parent_id: string | null;
  created_at: string;
}

// 최상위 댓글을 created_at 오름차순으로, 각 댓글의 답글도 created_at 오름차순으로 묶는다.
// 부모가 목록에 없는 답글(조회 개수 제한으로 잘린 경우)은 버린다.
export function groupComments<T extends CommentLike>(rows: readonly T[]): { comment: T; replies: T[] }[] {
  const byTime = (a: T, b: T) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1);
  const sorted = [...rows].sort(byTime);
  const tops = sorted.filter((row) => row.parent_id === null);
  const replies = new Map<string, T[]>();
  for (const row of sorted) {
    if (row.parent_id === null) continue;
    const list = replies.get(row.parent_id) ?? [];
    list.push(row);
    replies.set(row.parent_id, list);
  }
  return tops.map((comment) => ({ comment, replies: replies.get(comment.id) ?? [] }));
}
