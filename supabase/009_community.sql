-- Newby: 커뮤니티 (닉네임, 글, 이모지 반응, 댓글과 1단계 답글)
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 실행 순서: 이 파일 전체 실행 -> 맨 아래 notify pgrst, 'reload schema' (파일에 포함됨) -> 서버 배포
--   (SQL 이 먼저다. 새 서버는 profiles.nickname 컬럼을 select 하므로 컬럼이 없으면 프로필 조회가 모두 실패한다.)
--
-- RLS: 모든 테이블에 RLS 를 켜고, 본인 행만 읽는 "<table>_own" select 정책(for select to authenticated,
--   auth.uid() = user_id)만 둔다. insert/update/delete 정책은 두지 않는다.
--   (003_diary_mission.sql 은 for all 이지만, 커뮤니티는 쓰기를 서버만 하도록 더 좁힌다.)
--   서버는 service role 로 접근해 RLS 를 우회하고, 쓰기와 글/댓글/반응을 사람들 사이에서 보여주는 일을 맡는다.
--   클라이언트가 로그인 키로 직접 쓰면 서버의 rate limit 과 허용 이모지 목록을 우회할 수 있으므로 막는다.
--   클라이언트가 직접 조회해도 본인 행만 보이고, 남의 글, 남의 반응, 남의 댓글은 보이지 않는다.
--   (서버 코드에서도 쓰기와 삭제는 반드시 user_id 로 한정할 것)
-- profiles 의 nickname 은 기존 profiles 정책(profiles_select_own, profiles_update_own)이 그대로 적용된다.

begin;

-- updated_at 자동 갱신 함수 (003_diary_mission.sql 에도 같은 함수가 있으므로 create or replace)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ===========================================================================
-- 1. 닉네임
-- 무엇을: profiles.nickname (null 이면 서버가 name 을 대신 보여준다). 앞뒤 공백 제거 후 1~20자. 중복 허용.
-- 안 하면: 커뮤니티 작성자 이름과 PATCH /api/me 의 nickname 을 저장할 곳이 없다.
-- ===========================================================================
alter table public.profiles add column if not exists nickname text;

alter table public.profiles drop constraint if exists profiles_nickname_check;
alter table public.profiles
  add constraint profiles_nickname_check
  check (nickname is null or char_length(btrim(nickname)) between 1 and 20);

-- ===========================================================================
-- 2. 글
-- ===========================================================================
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  category text not null,
  title text not null,
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint posts_category_check check (category in ('work', 'company_life', 'free')),
  constraint posts_title_check check (char_length(btrim(title)) between 1 and 60),
  constraint posts_content_check check (char_length(btrim(content)) between 1 and 3000)
);

-- 최신순 목록과 카테고리별 최신순 목록 (cursor: created_at, id)
create index if not exists posts_created_at_id_idx
  on public.posts (created_at desc, id desc);
create index if not exists posts_category_created_at_id_idx
  on public.posts (category, created_at desc, id desc);

drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- 3. 이모지 반응
-- 한 사용자가 같은 글에 여러 이모지를 달 수 있고, 같은 이모지는 한 번만(복합 pk).
-- 허용 이모지 목록은 서버 상수에 있다. 디자인이 바뀌어도 DB 를 바꿀 필요가 없도록 컬럼에는 길이만 제한한다.
-- ===========================================================================
create table if not exists public.post_reactions (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, emoji),
  constraint post_reactions_emoji_check check (char_length(emoji) between 1 and 16)
);

-- pk 의 앞부분(post_id)이 같은 역할을 하지만, 글별 반응 조회용으로 따로 둔다.
create index if not exists post_reactions_post_id_idx
  on public.post_reactions (post_id);

-- ===========================================================================
-- 4. 댓글과 1단계 답글
-- 부모 댓글을 지우면 답글도 함께 지워진다 (on delete cascade).
-- ===========================================================================
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  parent_id uuid references public.comments (id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now(),
  constraint comments_content_check check (char_length(btrim(content)) between 1 and 1000),
  constraint comments_not_self_parent_check check (parent_id is null or parent_id <> id)
);

create index if not exists comments_post_id_created_at_idx
  on public.comments (post_id, created_at);
-- 부모 댓글을 지울 때 답글을 빨리 찾기 위한 인덱스
create index if not exists comments_parent_id_idx
  on public.comments (parent_id) where parent_id is not null;

-- 답글은 1단계만 허용한다. check 제약은 다른 행을 볼 수 없어서 트리거로 막는다.
--   - 부모 댓글이 같은 글에 있어야 하고, 부모 자신이 답글(parent_id 가 있음)이면 안 된다.
--   - 이미 답글이 달린 댓글을 답글로 바꾸는 것(수정)도 막는다.
-- 안 하면: 서버 검증을 우회한 쓰기(직접 SQL 등)로 2단계 이상의 답글이 생길 수 있다.
create or replace function public.comments_enforce_single_level()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_parent public.comments;
begin
  if new.parent_id is null then
    return new;
  end if;

  select * into v_parent from public.comments where id = new.parent_id;
  if not found then
    raise exception 'parent comment not found' using errcode = '23503';
  end if;
  if v_parent.post_id <> new.post_id then
    raise exception 'reply must be on the same post as its parent' using errcode = '23514';
  end if;
  if v_parent.parent_id is not null then
    raise exception 'replies are limited to one level' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and exists (select 1 from public.comments where parent_id = new.id) then
    raise exception 'a comment that has replies cannot become a reply' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists comments_single_level on public.comments;
create trigger comments_single_level
  before insert or update of parent_id, post_id on public.comments
  for each row execute function public.comments_enforce_single_level();

-- ===========================================================================
-- 5. RLS (본인 행 select 만 허용)
-- ===========================================================================
alter table public.posts enable row level security;
alter table public.post_reactions enable row level security;
alter table public.comments enable row level security;

-- select 만 허용한다. 서버가 service role 로 쓰기를 맡으므로, 클라이언트가 직접 쓰면
-- rate limit 과 허용 이모지 목록을 우회할 수 있다. (이미 for all 정책을 만든 DB 에서도 drop 후 다시 만든다)
drop policy if exists "posts_own" on public.posts;
create policy "posts_own" on public.posts
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "post_reactions_own" on public.post_reactions;
create policy "post_reactions_own" on public.post_reactions
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "comments_own" on public.comments;
create policy "comments_own" on public.comments
  for select to authenticated
  using (auth.uid() = user_id);

commit;

-- PostgREST 가 새 테이블과 컬럼을 알도록 스키마 캐시를 다시 읽게 한다. (위 DDL 이 끝난 뒤 실행)
-- 안 하면: 서버가 posts 등을 찾지 못해 "Could not find the table" 오류가 난다.
notify pgrst, 'reload schema';

-- 실행 후 확인 (SELECT 만)
-- 1) 테이블과 RLS: 세 테이블 모두 rowsecurity = true 여야 한다.
-- select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('posts','post_reactions','comments');
-- 2) 트리거 두 개: posts_set_updated_at, comments_single_level
-- select tgname, tgrelid::regclass from pg_trigger where tgname in ('posts_set_updated_at','comments_single_level');
-- 3) 닉네임 컬럼
-- select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'nickname';

-- 되돌리기 (주석 처리됨). 서버를 먼저 이전 버전으로 되돌린 뒤 실행할 것. 글, 댓글, 반응 데이터가 모두 사라진다.
-- begin;
-- drop table if exists public.comments;
-- drop function if exists public.comments_enforce_single_level();
-- drop table if exists public.post_reactions;
-- drop table if exists public.posts;
-- alter table public.profiles drop constraint if exists profiles_nickname_check;
-- alter table public.profiles drop column if exists nickname;
-- commit;
