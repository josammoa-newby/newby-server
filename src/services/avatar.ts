// 오리 조합(avatar) 형식. "표정-부리-악세서리" 위치 번호 문자열. 예: "2-0-5"
// 표정 0~6, 부리 0~6, 악세서리 0~9. DB CHECK(supabase/014_profile_avatar.sql)와 같은 규칙이다.
export const AVATAR_PATTERN = /^[0-6]-[0-6]-[0-9]$/;
export const AVATAR_FORMAT_HINT = '표정(0~6)-부리(0~6)-악세서리(0~9) 형식이어야 해요. 예: 2-0-5';
