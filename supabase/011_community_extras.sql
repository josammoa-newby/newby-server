-- Newby: 커뮤니티 2차 (도움돼요, 채택, 저장한 글, 내 활동 요약)
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 선행 조건: 009_community.sql, 010_nickname_cntrl.sql 이 적용되어 있어야 한다.
-- 실행 순서: 이 파일 전체 실행 -> 맨 아래 notify pgrst, 'reload schema' (파일에 포함됨) -> 서버 배포
--   (SQL 이 먼저다. 새 서버는 posts.accepted_comment_id 컬럼을 select 하므로 컬럼이 없으면 글 목록과 상세가 모두 실패한다.)
--
-- RLS: 009 의 최종 방식과 같다. 새 테이블 모두 RLS 를 켜고 본인 행만 읽는 "<table>_own" select 정책만 둔다.
--   insert/update/delete 정책은 없다. 쓰기는 서버(service role)만 한다.
--   클라이언트가 직접 쓰면 서버의 rate limit 과 규칙(본인 댓글 도움돼요 금지, 채택 권한)을 우회할 수 있다.
--
-- 안 하면: 서버의 helpful / bookmark / accept / me 요약 API 가 저장할 곳과 함수가 없어 모두 실패한다.

begin;

-- ===========================================================================
-- 1. 도움돼요 (댓글당 사용자 한 번)
-- ===========================================================================
create table if not exists public.comment_helpfuls (
  comment_id uuid not null references public.comments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

-- 댓글별 개수 조회용 (pk 앞부분이 같은 역할을 하지만 009 의 post_reactions 와 같은 방식으로 따로 둔다)
create index if not exists comment_helpfuls_comment_id_idx
  on public.comment_helpfuls (comment_id);

-- 본인 댓글에는 도움돼요를 누를 수 없다. 서버도 막지만 DB 에서도 막는다.
-- 안 하면: 서버 검증을 우회한 쓰기(직접 SQL 등)로 자기 댓글에 도움돼요를 쌓을 수 있다.
create or replace function public.comment_helpfuls_no_self()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_author uuid;
begin
  select user_id into v_author from public.comments where id = new.comment_id;
  if not found then
    raise exception 'comment not found' using errcode = '23503';
  end if;
  if v_author = new.user_id then
    raise exception 'cannot mark your own comment as helpful' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists comment_helpfuls_no_self on public.comment_helpfuls;
create trigger comment_helpfuls_no_self
  before insert on public.comment_helpfuls
  for each row execute function public.comment_helpfuls_no_self();

-- ===========================================================================
-- 2. 저장한 글 (북마크)
-- ===========================================================================
create table if not exists public.post_bookmarks (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- 내가 저장한 글을 저장한 시각 내림차순으로 읽는 cursor 페이지네이션용
create index if not exists post_bookmarks_user_created_idx
  on public.post_bookmarks (user_id, created_at desc, post_id desc);

-- ===========================================================================
-- 3. 채택
-- 채택된 댓글이 지워지면 채택만 풀린다 (on delete set null). 글은 그대로다.
-- 외래 키 이름을 고정한다: posts 와 comments 사이에 관계가 둘(comments.post_id, posts.accepted_comment_id)이
--   생기므로, PostgREST 임베드에서 서버가 이름으로 어느 관계인지 지정한다 (comments!comments_post_id_fkey).
-- ===========================================================================
alter table public.posts add column if not exists accepted_comment_id uuid;

alter table public.posts drop constraint if exists posts_accepted_comment_id_fkey;
alter table public.posts
  add constraint posts_accepted_comment_id_fkey
  foreign key (accepted_comment_id) references public.comments (id) on delete set null;

create index if not exists posts_accepted_comment_id_idx
  on public.posts (accepted_comment_id) where accepted_comment_id is not null;

-- 채택 규칙을 DB 에서도 막는다 (009 의 comments_enforce_single_level 과 같은 방식: 트리거 + 에러 코드)
--   - 댓글이 없으면 23503 (외래 키 위반과 같은 코드)
--   - 같은 글의 댓글이 아니면 23514
--   - 최상위 댓글(parent_id is null)이 아니면 23514
--   - 글쓴이 본인의 댓글이면 23514
-- 값이 바뀌지 않았거나 null(채택 해제, 채택 댓글 삭제로 set null 이 될 때)이면 검사하지 않는다.
-- 서버는 저장소에서 23514/23503 을 400 VALIDATION_ERROR 로 바꾼다.
-- 한계: 채택된 뒤에 그 댓글의 parent_id / post_id 를 바꾸는 직접 SQL 은 막지 않는다. (서버는 그런 수정을 하지 않는다)
create or replace function public.posts_enforce_accepted_comment()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_comment public.comments;
begin
  if new.accepted_comment_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.accepted_comment_id is not distinct from old.accepted_comment_id then
    return new;
  end if;

  select * into v_comment from public.comments where id = new.accepted_comment_id;
  if not found then
    raise exception 'accepted comment not found' using errcode = '23503';
  end if;
  if v_comment.post_id <> new.id then
    raise exception 'accepted comment must belong to the same post' using errcode = '23514';
  end if;
  if v_comment.parent_id is not null then
    raise exception 'only a top-level comment can be accepted' using errcode = '23514';
  end if;
  if v_comment.user_id = new.user_id then
    raise exception 'the post author cannot accept their own comment' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists posts_accepted_comment_rule on public.posts;
create trigger posts_accepted_comment_rule
  before insert or update of accepted_comment_id on public.posts
  for each row execute function public.posts_enforce_accepted_comment();

-- 채택 변경이 글의 updated_at(수정 시각)을 바꾸지 않도록, 009 의 갱신 트리거를 본문 수정 컬럼으로 한정한다.
-- 안 하면: 채택하거나 채택된 댓글이 지워질 때마다 글이 수정된 것처럼 updatedAt 이 바뀐다.
drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at
  before update of category, title, content on public.posts
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- 4. 내 활동 목록용 인덱스 (내가 쓴 글, 내가 쓴 댓글을 최신순 cursor 로 읽는다)
-- ===========================================================================
create index if not exists posts_user_created_at_id_idx
  on public.posts (user_id, created_at desc, id desc);
create index if not exists comments_user_created_at_id_idx
  on public.comments (user_id, created_at desc, id desc);

-- ===========================================================================
-- 5. 내 활동 요약: 한 번의 호출로 네 개의 숫자를 돌려준다.
-- acceptedCount = 내가 쓴 댓글 중 채택된 수
-- 권한: service_role 만 실행한다. (007 과 같은 이유: 안 막으면 로그인한 누구나 남의 user_id 로 호출할 수 있다)
-- ===========================================================================
create or replace function public.community_my_summary(p_user_id uuid)
returns json
language sql
stable
set search_path = public
as $$
  select json_build_object(
    'postCount', (select count(*) from public.posts where user_id = p_user_id),
    'commentCount', (select count(*) from public.comments where user_id = p_user_id),
    'acceptedCount', (
      select count(*)
      from public.posts p
      join public.comments c on c.id = p.accepted_comment_id
      where c.user_id = p_user_id
    ),
    'savedCount', (select count(*) from public.post_bookmarks where user_id = p_user_id)
  );
$$;

revoke all on function public.community_my_summary(uuid) from public, anon, authenticated;
grant execute on function public.community_my_summary(uuid) to service_role;

-- ===========================================================================
-- 6. RLS (009 최종 방식: 본인 행 select 만 허용)
-- ===========================================================================
alter table public.comment_helpfuls enable row level security;
alter table public.post_bookmarks enable row level security;

-- select 만 허용한다. 서버가 service role 로 쓰기를 맡으므로, 클라이언트가 직접 쓰면
-- rate limit 과 서버 규칙을 우회할 수 있다.
drop policy if exists "comment_helpfuls_own" on public.comment_helpfuls;
create policy "comment_helpfuls_own" on public.comment_helpfuls
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "post_bookmarks_own" on public.post_bookmarks;
create policy "post_bookmarks_own" on public.post_bookmarks
  for select to authenticated
  using (auth.uid() = user_id);

commit;

-- PostgREST 가 새 테이블, 컬럼, 함수를 알도록 스키마 캐시를 다시 읽게 한다. (위 DDL 이 끝난 뒤 실행)
-- 안 하면: 서버가 comment_helpfuls 등을 찾지 못해 "Could not find the table" 오류가 난다.
notify pgrst, 'reload schema';

-- 실행 후 확인 (SELECT 만)
-- 1) 새 테이블 두 개의 RLS: rowsecurity = true
-- select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('comment_helpfuls','post_bookmarks');
-- 2) 트리거: comment_helpfuls_no_self, posts_accepted_comment_rule, posts_set_updated_at
-- select tgname, tgrelid::regclass from pg_trigger where tgname in ('comment_helpfuls_no_self','posts_accepted_comment_rule','posts_set_updated_at');
-- 3) 채택 컬럼과 외래 키 (confdeltype 이 n 이면 on delete set null)
-- select conname, confdeltype from pg_constraint where conname = 'posts_accepted_comment_id_fkey';
-- 4) 요약 함수 (내 user_id 로 바꿔서 실행): {"postCount":..,"commentCount":..,"acceptedCount":..,"savedCount":..}
-- select public.community_my_summary('00000000-0000-0000-0000-000000000000'::uuid);
-- 5) 정책: 두 테이블 모두 cmd = SELECT 하나뿐
-- select tablename, policyname, cmd from pg_policies where tablename in ('comment_helpfuls','post_bookmarks');

-- 되돌리기 (주석 처리됨). 서버를 먼저 009/010 시점의 버전으로 되돌린 뒤 실행할 것. 도움돼요, 저장, 채택 데이터가 모두 사라진다.
-- begin;
-- drop function if exists public.community_my_summary(uuid);
-- drop index if exists public.comments_user_created_at_id_idx;
-- drop index if exists public.posts_user_created_at_id_idx;
-- drop trigger if exists posts_accepted_comment_rule on public.posts;
-- drop function if exists public.posts_enforce_accepted_comment();
-- drop trigger if exists posts_set_updated_at on public.posts;
-- create trigger posts_set_updated_at
--   before update on public.posts
--   for each row execute function public.set_updated_at();
-- alter table public.posts drop constraint if exists posts_accepted_comment_id_fkey;
-- drop index if exists public.posts_accepted_comment_id_idx;
-- alter table public.posts drop column if exists accepted_comment_id;
-- drop table if exists public.post_bookmarks;
-- drop trigger if exists comment_helpfuls_no_self on public.comment_helpfuls;
-- drop function if exists public.comment_helpfuls_no_self();
-- drop table if exists public.comment_helpfuls;
-- commit;
