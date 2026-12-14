-- Newby: 프로필 오리 조합 (avatar)
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 선행 조건: 013_daily_poll.sql 까지 적용되어 있어야 한다.
-- 실행 순서: 이 파일 전체 실행 -> 맨 아래 notify pgrst, 'reload schema' (파일에 포함됨) -> 서버 배포
--   (서버 배포 전에 먼저 실행해야 한다. 새 서버는 profiles.avatar 컬럼을 select 하므로 컬럼이 없으면 프로필 조회가 모두 실패하고, 로그인까지 실패한다.)
--
-- 무엇을: profiles.avatar (null 가능). "표정-부리-악세서리" 위치 번호 문자열. 예: "2-0-5"
--   표정 0~6, 부리 0~6, 악세서리 0~9. null 은 아직 고르지 않았다는 뜻이다. (서버도 기본값을 채우지 않고 null 그대로 내려준다)
-- 왜 DB 에서도 막나: 기존 profiles_update_own 정책 때문에 클라이언트가 로그인 키로 profiles 를 직접 수정할 수 있다.
--   서버의 검증 규칙(PATCH /api/me)을 우회하지 못하도록 010, 012 와 같은 방식으로 제약을 건다.
-- 안 하면: PATCH /api/me 의 avatar 를 저장할 곳이 없다. (직접 수정으로 형식이 틀린 값이 저장될 수도 있다)

begin;

alter table public.profiles add column if not exists avatar text;

alter table public.profiles drop constraint if exists profiles_avatar_check;
alter table public.profiles
  add constraint profiles_avatar_check
  check (avatar is null or avatar ~ '^[0-6]-[0-6]-[0-9]$');

commit;

-- PostgREST 가 새 컬럼을 알도록 스키마 캐시를 다시 읽게 한다. (위 DDL 이 끝난 뒤 실행)
-- 안 하면: 서버가 avatar 컬럼을 찾지 못해 프로필 조회가 실패한다.
notify pgrst, 'reload schema';

-- 실행 후 확인 (SELECT 만)
-- 1) 컬럼 존재
-- select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar';
-- 2) CHECK 제약 존재
-- select conname, pg_get_constraintdef(oid) from pg_constraint where conname = 'profiles_avatar_check';
-- 3) 기존 행은 모두 null 이어야 한다 (모두 null 이면 not_null_count = 0)
-- select count(*) filter (where avatar is not null) as not_null_count, count(*) as total from public.profiles;

-- 되돌리기 (주석 처리됨). 서버를 먼저 013 시점의 버전으로 되돌린 뒤 실행할 것. 저장된 오리 조합이 모두 사라진다.
-- begin;
-- alter table public.profiles drop constraint if exists profiles_avatar_check;
-- alter table public.profiles drop column if exists avatar;
-- commit;
