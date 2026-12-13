-- Newby: 닉네임 제어문자 금지를 DB 에서도 강제
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 실행 순서: 009_community.sql 이후에 이 파일 전체 실행 (서버 배포와 순서는 상관없다. 서버는 이미 같은 규칙으로 검증한다)
--
-- 무엇을: profiles_nickname_check 를 교체한다. 앞뒤 공백 제거 후 1~20자(009 와 같음)에,
--   제어문자(줄바꿈, 탭 등, [[:cntrl:]])가 없어야 한다는 조건을 더한다.
-- 왜: 기존 profiles_update_own 정책 때문에 클라이언트가 로그인 키로 profiles.nickname 을 직접 수정할 수 있다.
--   그러면 서버(PATCH /api/me)의 "제어문자 금지" 규칙을 우회해 개행이 든 닉네임을 저장할 수 있다.
--   그래서 같은 규칙을 DB 제약으로도 강제한다.
-- 안 하면: 직접 수정으로 개행 등이 든 닉네임이 저장되어 커뮤니티 화면(작성자 이름)이 깨질 수 있다.
--
-- 주의: 기존 행에 제어문자가 든 닉네임이 있으면 add constraint 가 실패한다(트랜잭션이 롤백되어 아무것도 바뀌지 않는다).
--   그럴 때는 아래 점검 쿼리로 찾아서 테스트 계정을 먼저 지우거나 값을 고친 뒤 다시 실행할 것.
--   점검: select id, nickname from public.profiles where nickname ~ '[[:cntrl:]]';

begin;

alter table public.profiles drop constraint if exists profiles_nickname_check;
alter table public.profiles
  add constraint profiles_nickname_check
  check (
    nickname is null
    or (char_length(btrim(nickname)) between 1 and 20 and nickname !~ '[[:cntrl:]]')
  );

commit;

-- 실행 후 확인 (SELECT 만): 정의에 [[:cntrl:]] 조건이 들어 있어야 한다.
-- select conname, pg_get_constraintdef(oid) from pg_constraint where conname = 'profiles_nickname_check';

-- 되돌리기 (주석 처리됨): 009 의 원래 check 로 되돌린다.
-- begin;
-- alter table public.profiles drop constraint if exists profiles_nickname_check;
-- alter table public.profiles
--   add constraint profiles_nickname_check
--   check (nickname is null or char_length(btrim(nickname)) between 1 and 20);
-- commit;
