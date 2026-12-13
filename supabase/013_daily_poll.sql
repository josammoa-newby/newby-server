-- Newby: 홈 "오늘의 투표" (하루 1개 2지선다 질문 + 투표)
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 실행 순서: 이 파일 전체 실행 -> (파일 끝의 notify pgrst 포함) -> 서버 배포
--   (SQL 이 먼저다. 새 서버는 polls / poll_votes 테이블을 읽고 쓰므로 없으면 /api/polls 가 실패한다.)
--
-- RLS: 두 테이블 모두 RLS 를 켠다. 쓰기 정책(insert/update/delete)은 두지 않는다.
--   - polls: 로그인한 사용자(authenticated)는 모든 질문을 읽을 수 있다. (질문은 모두에게 같은 공개 정보)
--   - poll_votes: 본인 행만 읽는다. 남의 투표는 보이지 않는다.
--   서버는 service role 로 접근해 RLS 를 우회하고, 질문 생성, 투표 쓰기, 집계를 맡는다.
--   클라이언트가 로그인 키로 직접 쓰면 "하루 안에서만 변경", 서버의 rate limit 을 우회할 수 있으므로 막는다.
--
-- 날짜: poll_date 는 한국시간(KST) 날짜다. 계산은 서버가 한다. (DB 시간대와 무관)

begin;

-- ===========================================================================
-- 1. 오늘의 질문
-- 무엇을: 날짜당 질문 1개(poll_date unique). 서버가 LLM 으로 만들고, 실패하면 예비 질문(fallback)을 저장한다.
-- 안 하면: 같은 날 동시 요청이 와도 질문이 하나로 고정된다는 보장(unique + on conflict do nothing)이 없다.
-- ===========================================================================
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  poll_date date not null unique,
  question text not null,
  option_a text not null,
  option_b text not null,
  source text not null,
  created_at timestamptz not null default now(),
  constraint polls_question_check
    check (char_length(btrim(question)) between 1 and 80 and question !~ '[[:cntrl:]]'),
  constraint polls_option_a_check
    check (char_length(btrim(option_a)) between 1 and 30 and option_a !~ '[[:cntrl:]]'),
  constraint polls_option_b_check
    check (char_length(btrim(option_b)) between 1 and 30 and option_b !~ '[[:cntrl:]]'),
  constraint polls_source_check check (source in ('llm', 'fallback'))
);

-- ===========================================================================
-- 2. 투표
-- 사용자당 질문 1표(복합 pk). 하루 안에서 바꿀 수 있어서 updated_at 을 둔다. (갱신은 서버가 한다)
-- 질문 또는 사용자가 삭제되면 함께 지워진다. (회원 탈퇴는 auth.users 삭제에서 cascade 로 이어진다)
-- ===========================================================================
create table if not exists public.poll_votes (
  poll_id uuid not null references public.polls (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  choice text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (poll_id, user_id),
  constraint poll_votes_choice_check check (choice in ('a', 'b'))
);

-- 질문별 집계용 (pk 의 앞부분과 같지만 집계 쿼리를 위해 따로 둔다)
create index if not exists poll_votes_poll_id_idx on public.poll_votes (poll_id);

-- ===========================================================================
-- 3. RLS
-- ===========================================================================
alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;

drop policy if exists polls_select_authenticated on public.polls;
create policy polls_select_authenticated on public.polls
  for select to authenticated
  using (true);

drop policy if exists poll_votes_own on public.poll_votes;
create policy poll_votes_own on public.poll_votes
  for select to authenticated
  using (auth.uid() = user_id);

commit;

notify pgrst, 'reload schema';

-- ===========================================================================
-- 확인 쿼리 (실행 후 필요하면 주석을 풀어서 실행)
-- ===========================================================================
-- 1) RLS 켜짐: 2행 모두 relrowsecurity = true
-- select relname, relrowsecurity from pg_class
--  where oid in ('public.polls'::regclass, 'public.poll_votes'::regclass);
--
-- 2) 정책 목록: polls_select_authenticated(select), poll_votes_own(select) 두 개만 있어야 한다
-- select tablename, policyname, cmd, roles, qual from pg_policies
--  where schemaname = 'public' and tablename in ('polls', 'poll_votes') order by 1, 2;
--
-- 3) FK 삭제 규칙: confdeltype = 'c' (cascade) 가 poll_votes 에 2개 (poll_id -> polls, user_id -> auth.users)
-- select conrelid::regclass as tbl, conname, confrelid::regclass as ref, confdeltype
--   from pg_constraint
--  where contype = 'f' and conrelid = 'public.poll_votes'::regclass;
--
-- 롤백(데이터가 모두 지워진다):
-- drop table if exists public.poll_votes;
-- drop table if exists public.polls;
-- notify pgrst, 'reload schema';
