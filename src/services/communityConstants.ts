// 커뮤니티 상수. 디자인이 확정되면 이 파일의 값만 바꾸면 된다.

export const POST_CATEGORIES = ['work', 'company_life', 'free'] as const;
export type PostCategory = (typeof POST_CATEGORIES)[number];

// 허용 이모지 (임시 6개). 목록 밖의 값은 400. 순서는 같은 개수일 때의 정렬 순서로도 쓴다.
export const ALLOWED_EMOJIS = ['👍', '😆', '😢', '😭', '🔥', '👏'] as const;

export const MAX_TITLE = 60;
export const MAX_POST_CONTENT = 3000;
export const MAX_COMMENT_CONTENT = 1000;
export const MAX_NICKNAME = 20;

export const DEFAULT_LIST_LIMIT = 20;
export const MAX_LIST_LIMIT = 50;

// 인기 글: 최근 며칠 글만, 점수 = 반응 수 + 댓글 수 x 2, 상위 몇 개까지
export const POPULAR_DAYS = 14;
export const POPULAR_LIMIT = 30;
export const POPULAR_COMMENT_WEIGHT = 2;
// 인기 글 후보를 읽어 오는 최대 글 수 (최신순). 이보다 많으면 오래된 글은 후보에서 빠진다.
export const POPULAR_CANDIDATE_LIMIT = 500;

export const MAX_COMMENTS_PER_REQUEST = 200;
// 목록 미리보기에 보여줄 이모지 수
export const REACTION_PREVIEW_COUNT = 3;
