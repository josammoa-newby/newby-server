-- Newby: 일기 제목(diaries.title)과 일기 XP 20
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 선행 조건: 006_diary_xp.sql, 007_diary_xp_functions.sql 이 적용되어 있어야 한다.
-- 실행 순서: 이 파일 전체 실행 -> 맨 아래 notify pgrst, 'reload schema' 실행 -> 서버 배포
--   (SQL 이 먼저다. 새 서버는 title 컬럼과 create_diary 의 p_title 인자가 있어야 동작한다.)
-- 주의: 이 파일을 적용한 뒤에는 007 을 다시 실행하지 말 것. 007 은 인자 6개짜리 create_diary 와
--   XP 10 버전 함수를 다시 만들어서, 인자 7개짜리와 겹치는(오버로드) 함수가 생기고 지급량이 10 으로 돌아간다.
--
-- 이 파일이 하는 일
--   1. diaries.title 추가 (null 이거나 앞뒤 공백 제거 후 1~50자)
--   2. 일기 지급량을 diary_xp_reward() 한 곳에서 정하고 20 으로 변경 (create_diary, move_diary_date 가 이 함수를 쓴다)
--   3. create_diary 에 p_title 추가 (인자 6개짜리는 지운다), diary_to_json 에 title 추가, move_diary_date 가 title 을 처리
--   규칙(오늘만 지급, 하루 1회, 기록된 값만큼 회수, 스트릭)은 007 과 같다.
--
-- 이미 xp_awarded = 10 으로 기록된 기존 일기는 바꾸지 않는다. 삭제하거나 날짜를 옮길 때는
--   일기에 기록된 xp_awarded 만큼 회수하므로 기존 일기는 10, 새 일기는 20 이 회수된다.
-- 지급량을 바꿔도 006 의 유니크 인덱스((user_id, date) where xp_awarded > 0)는 그대로 유효하다.

-- ===========================================================================
-- 1. 제목 컬럼
-- 안 하면: 서버가 title 을 저장하거나 읽을 수 없다. (새 서버는 title 컬럼을 select 하므로 컬럼이 없으면 모든 일기 조회가 실패한다)
-- ===========================================================================
alter table public.diaries add column if not exists title text;

alter table public.diaries drop constraint if exists diaries_title_check;
alter table public.diaries
  add constraint diaries_title_check
  check (title is null or char_length(btrim(title)) between 1 and 50);

-- ===========================================================================
-- 2. 지급량
-- 한 곳에서 정한다. 바꾸려면 이 함수만 바꾸면 된다. 이미 기록된 xp_awarded 는 영향을 받지 않는다.
-- ===========================================================================
create or replace function public.diary_xp_reward()
returns int
language sql
immutable
set search_path = public
as $$ select 20; $$;

-- ===========================================================================
-- 3. 함수
-- ===========================================================================

-- 일기 행을 서버의 DiaryRow 모양(JSON)으로 바꾼다. 007 에서 title 이 추가됐다. xp_awarded 는 내보내지 않는다.
create or replace function public.diary_to_json(d public.diaries)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'id', d.id,
    'date', d.date,
    'title', d.title,
    'content', d.content,
    'mood', d.mood,
    'source', d.source,
    'message_id', d.message_id,
    'created_at', d.created_at,
    'updated_at', d.updated_at,
    'analysis', d.analysis,
    'analyzed_at', d.analyzed_at
  );
$$;

-- 인자 6개짜리 create_diary 를 지운다.
-- 안 하면: p_title 이 있는 새 함수와 이름이 같은 함수가 둘 남아서(오버로드) 이름 있는 인자로 호출할 때
--   인자 6개만 보내면 두 함수가 모두 맞아 "함수를 고를 수 없다"(PGRST203) 오류가 난다.
drop function if exists public.create_diary(uuid, date, text, text, text, uuid);

-- 일기 생성 + (조건이 맞으면) diary_xp_reward() 만큼 지급
-- p_title 은 마지막 인자이고 기본값이 null 이다. 그래서 title 을 모르는 이전 서버가 6개 인자만 이름으로 불러도 이 함수가 호출된다.
-- 반환: { diary, awarded, xp_before, xp_after, streak, last_active_date }
create or replace function public.create_diary(
  p_user_id uuid,
  p_date date,
  p_content text,
  p_mood text,
  p_source text,
  p_message_id uuid,
  p_title text default null
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_stats public.user_stats;
  v_after public.user_stats;
  v_diary public.diaries;
  v_award int := 0;
begin
  v_stats := public.diary_lock_stats(p_user_id);
  v_after := v_stats;

  if p_date = v_today and not exists (
    select 1 from public.diaries
    where user_id = p_user_id and date = p_date and xp_awarded > 0
  ) then
    v_award := public.diary_xp_reward();
  end if;

  insert into public.diaries (user_id, date, title, content, mood, source, message_id, xp_awarded)
  values (p_user_id, p_date, p_title, p_content, p_mood, p_source, p_message_id, v_award)
  returning * into v_diary;

  if v_award > 0 then
    update public.user_stats
    set xp = xp + v_award,
        streak = case
          when v_stats.last_active_date = v_today then greatest(v_stats.streak, 1)
          when v_stats.last_active_date = v_today - 1 then v_stats.streak + 1
          else 1
        end,
        last_active_date = v_today
    where user_id = p_user_id
    returning * into v_after;
  end if;

  return jsonb_build_object(
    'diary', public.diary_to_json(v_diary),
    'awarded', v_award > 0,
    'xp_before', v_stats.xp,
    'xp_after', v_after.xp,
    'streak', v_after.streak,
    'last_active_date', v_after.last_active_date
  );
end;
$$;

-- 일기 수정(날짜 변경 포함). 서버가 날짜가 실제로 바뀔 때만 부른다.
-- p_patch 는 서버의 PATCH 컬럼 객체 그대로다: date, (선택) title, content, mood, analysis(null), analyzed_at(null).
--   title/content/mood 는 키가 있을 때만 바꾸고(title, mood 가 JSON null 이면 비움),
--   analysis/analyzed_at 은 키가 있으면 null 로 초기화한다.
-- XP: 받은 일기의 날짜를 바꾸면 기록된 xp_awarded 만큼 회수하고 0 으로. 새 날짜가 오늘이고 그날 받은 일기가 없으면 다시 diary_xp_reward() 만큼 지급.
-- 내 일기가 없으면 null. 반환: { diary, awarded, revoked, xp_before, xp_after, streak, last_active_date }
create or replace function public.move_diary_date(p_user_id uuid, p_id uuid, p_patch jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_stats public.user_stats;
  v_after public.user_stats;
  v_old public.diaries;
  v_diary public.diaries;
  v_new_date date;
  v_new_award int;
  v_award int := 0;
begin
  v_stats := public.diary_lock_stats(p_user_id);
  v_after := v_stats;

  select * into v_old from public.diaries where id = p_id and user_id = p_user_id for update;
  if not found then
    return null;
  end if;

  v_new_date := coalesce((p_patch ->> 'date')::date, v_old.date);
  v_new_award := v_old.xp_awarded;

  if v_new_date <> v_old.date then
    v_new_award := 0;

    if v_old.xp_awarded > 0 then
      update public.user_stats
      set xp = greatest(0, xp - v_old.xp_awarded)
      where user_id = p_user_id
      returning * into v_after;
    end if;

    if v_new_date = v_today and not exists (
      select 1 from public.diaries
      where user_id = p_user_id and date = v_new_date and xp_awarded > 0
    ) then
      v_award := public.diary_xp_reward();
      v_new_award := v_award;
      update public.user_stats
      set xp = xp + v_award,
          streak = case
            when v_after.last_active_date = v_today then greatest(v_after.streak, 1)
            when v_after.last_active_date = v_today - 1 then v_after.streak + 1
            else 1
          end,
          last_active_date = v_today
      where user_id = p_user_id
      returning * into v_after;
    end if;
  end if;

  update public.diaries
  set date = v_new_date,
      title = case when jsonb_exists(p_patch, 'title') then p_patch ->> 'title' else title end,
      content = case when jsonb_exists(p_patch, 'content') then p_patch ->> 'content' else content end,
      mood = case when jsonb_exists(p_patch, 'mood') then p_patch ->> 'mood' else mood end,
      analysis = case when jsonb_exists(p_patch, 'analysis') then null else analysis end,
      analyzed_at = case when jsonb_exists(p_patch, 'analyzed_at') then null else analyzed_at end,
      xp_awarded = v_new_award
  where id = p_id and user_id = p_user_id
  returning * into v_diary;

  return jsonb_build_object(
    'diary', public.diary_to_json(v_diary),
    'awarded', v_award > 0,
    'revoked', case when v_new_date <> v_old.date then v_old.xp_awarded else 0 end,
    'xp_before', v_stats.xp,
    'xp_after', v_after.xp,
    'streak', v_after.streak,
    'last_active_date', v_after.last_active_date
  );
end;
$$;

-- 권한: service_role 만 실행 (007 과 같다). 새 시그니처 기준으로 다시 지정한다.
-- diary_to_json, move_diary_date 는 create or replace 로 권한이 유지되지만 같은 문장을 다시 실행해도 안전하다.
revoke all on function public.diary_xp_reward() from public, anon, authenticated;
revoke all on function public.diary_to_json(public.diaries) from public, anon, authenticated;
revoke all on function public.create_diary(uuid, date, text, text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.move_diary_date(uuid, uuid, jsonb) from public, anon, authenticated;

grant execute on function public.diary_xp_reward() to service_role;
grant execute on function public.diary_to_json(public.diaries) to service_role;
grant execute on function public.create_diary(uuid, date, text, text, text, uuid, text) to service_role;
grant execute on function public.move_diary_date(uuid, uuid, jsonb) to service_role;

-- PostgREST 가 새 함수 시그니처(p_title)를 알도록 스키마 캐시를 다시 읽게 한다. (위 DDL 이 끝난 뒤 실행)
-- 안 하면: 새 서버가 p_title 을 보내도 캐시에 없는 인자라 "Could not find the function" 오류가 난다.
notify pgrst, 'reload schema';

-- 실행 후 확인 (SELECT 만)
-- 1) create_diary 가 7개 인자 하나만 있어야 한다. (결과 1행, args 에 p_title 포함)
-- select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname = 'create_diary';
-- 2) 지급량이 20 인지
-- select public.diary_xp_reward();
-- 3) 권한: service_role 외에 anon, authenticated, PUBLIC 이 없어야 한다.
-- select p.proname, p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname in ('create_diary','move_diary_date','diary_to_json','diary_xp_reward');

-- 되돌리기 (주석 처리됨). 서버를 먼저 이전 버전으로 되돌린 뒤 실행하고, 이어서 007 의 create_diary/move_diary_date/diary_to_json 정의를 다시 실행해 10 짜리로 되돌린다.
-- drop function if exists public.create_diary(uuid, date, text, text, text, uuid, text);
-- drop function if exists public.diary_xp_reward();
-- alter table public.diaries drop constraint if exists diaries_title_check;
-- alter table public.diaries drop column if exists title;
-- (title 컬럼을 지우면 diary_to_json 이 실패하므로 007 의 diary_to_json 을 먼저 다시 만들 것)
