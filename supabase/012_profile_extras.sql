-- Newby: 마이페이지 (상태 메시지) + 회원 탈퇴 점검
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 선행 조건: 011_community_extras.sql 까지 적용되어 있어야 한다.
-- 실행 순서: 이 파일 전체 실행 -> 맨 아래 notify pgrst, 'reload schema' (파일에 포함됨) -> 서버 배포
--   (SQL 이 먼저다. 새 서버는 profiles.status_message 컬럼을 select 하므로 컬럼이 없으면 프로필 조회가 모두 실패한다.)
--
-- 무엇을: profiles.status_message (null 가능, 중복 허용). 앞뒤 공백 제거 후 1~30자이고 제어문자([[:cntrl:]])가 없어야 한다.
-- 왜 DB 에서도 막나: 기존 profiles_update_own 정책 때문에 클라이언트가 로그인 키로 profiles 를 직접 수정할 수 있다.
--   서버의 검증 규칙(PATCH /api/me)을 우회하지 못하도록 010 의 닉네임과 같은 방식으로 제약을 건다.
-- 안 하면: PATCH /api/me 의 statusMessage 를 저장할 곳이 없다. (직접 수정으로 개행 등이 든 값이 저장될 수도 있다)
--
-- 회원 탈퇴(DELETE /api/me)는 서버가 auth user 를 admin API 로 삭제하고, 나머지는 외래 키 cascade 가 지운다.
--   supabase/*.sql 전체를 읽어 정리한 결과, 사용자를 참조하는 모든 외래 키가 on delete cascade 이거나
--   (ai_sessions.supervisor_id, posts.accepted_comment_id) 같은 삭제 대상 안에서만 쓰이는 set null 이라
--   이 파일에서 바꿀 외래 키는 없다. (표는 PR 보고서 참고. 실제 DB 가 파일과 같은지는 아래 확인 쿼리 1) 로 확인할 것)
--   남는 것: 006_diary_xp.sql 이 만든 백업 테이블 diaries_backup_20261210, user_stats_backup_20261210 은
--   외래 키가 없는 사본이라 탈퇴해도 그 사용자의 일기 내용과 통계가 남는다. 필요 없어졌다면 아래 3) 으로 지울 것.

begin;

alter table public.profiles add column if not exists status_message text;

alter table public.profiles drop constraint if exists profiles_status_message_check;
alter table public.profiles
  add constraint profiles_status_message_check
  check (
    status_message is null
    or (char_length(btrim(status_message)) between 1 and 30 and status_message !~ '[[:cntrl:]]')
  );

commit;

-- PostgREST 가 새 컬럼을 알도록 스키마 캐시를 다시 읽게 한다. (위 DDL 이 끝난 뒤 실행)
-- 안 하면: 서버가 status_message 컬럼을 찾지 못해 프로필 조회가 실패한다.
notify pgrst, 'reload schema';

-- 실행 후 확인 (SELECT 만)
-- 1) 컬럼과 제약
-- select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'status_message';
-- select conname, pg_get_constraintdef(oid) from pg_constraint where conname = 'profiles_status_message_check';
--
-- 2) 탈퇴 시 정리되는지: auth.users 와 public.profiles 를 참조하는 모든 외래 키와 삭제 동작
--    confdeltype: c = cascade (삭제 시 같이 삭제), n = set null, a = no action, r = restrict, d = set default
--    c 가 아닌 것이 사용자 데이터를 가리키면 탈퇴가 막히거나 데이터가 남는다. (이 프로젝트는 posts.accepted_comment_id, ai_sessions.supervisor_id 만 n 이 정상)
-- select conrelid::regclass as table_name, conname, confrelid::regclass as references_table, confdeltype
-- from pg_constraint
-- where contype = 'f' and confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
-- order by 1, 2;
--
-- 3) (선택) 006 백업 테이블 정리: 일기 XP 이전 데이터 복구가 더 필요 없을 때만. 있는지부터 확인한다.
-- select to_regclass('public.diaries_backup_20261210'), to_regclass('public.user_stats_backup_20261210');
-- drop table if exists public.diaries_backup_20261210;
-- drop table if exists public.user_stats_backup_20261210;

-- 되돌리기 (주석 처리됨). 서버를 먼저 011 시점의 버전으로 되돌린 뒤 실행할 것. 상태 메시지 데이터가 모두 사라진다.
-- begin;
-- alter table public.profiles drop constraint if exists profiles_status_message_check;
-- alter table public.profiles drop column if exists status_message;
-- commit;
