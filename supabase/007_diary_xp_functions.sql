-- Newby: 일기 XP 지급/회수 함수 (create_diary, delete_diary, move_diary_date)
-- 주의: 008_diary_title.sql 을 적용한 뒤에는 이 파일을 다시 실행하지 말 것. (인자 6개짜리 create_diary 가 다시 생겨 오버로드가 되고, 지급량이 10 으로 돌아간다)
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 create or replace 로 작성)
--
-- 선행 조건: 006_diary_xp.sql 이 적용되어 있어야 한다. (diaries.xp_awarded 와 유니크 인덱스)
-- 실행 순서: 007 실행 -> 006 의 백필 블록 재실행(2~4단계, 그 사이 새로 쓰인 일기 보정) -> 5단계 검증 -> 서버 배포
--
-- 왜 함수인가: 일기 저장과 경험치 반영을 한 트랜잭션으로 묶는다. 안 그러면 일기만 저장되고 XP 반영이 실패하는
--   일이 생긴다. (함수 안의 문장은 전부 성공하거나 전부 취소된다. 에러는 삼키지 않고 서버로 그대로 올라간다.)
-- 잠금: 모든 함수는 먼저 user_stats 행을 select ... for update 로 잠가서(없으면 만든 뒤) 같은 사용자의
--   일기 요청이 동시에 와도 하루 지급이 한 번만 되게 한다.
--   주의: 미션의 addXp(서버 코드)는 이 잠금을 쓰지 않고 읽은 뒤 쓴다. 두 경로가 정확히 동시에 돌면
--   한쪽 변경이 덮어써질 수 있으며, 이는 미션 XP 를 손보는 PR 에서 해결한다.
-- 권한: 함수는 service_role(서버)만 실행할 수 있다. PostgREST 로 노출되는 public 함수이므로 anon, authenticated 는
--   반드시 막아야 한다. (안 막으면 로그인한 누구나 남의 user_id 로 호출해 XP 를 바꿀 수 있다)
--
-- 규칙
--   - "오늘"은 한국 시간: (now() at time zone 'Asia/Seoul')::date. 서버 TS 의 todayKst/kstDate 와 같은 값이다.
--     (둘 다 UTC+9 고정이고 한국은 서머타임이 없다. 예: UTC 14:59:59 = KST 23:59:59 같은 날, UTC 15:00:00 = KST 다음 날 00:00:00)
--   - 지급(+10): 일기 날짜가 오늘이고, 그날 xp_awarded > 0 인 일기가 아직 없을 때만. 그 일기에 xp_awarded = 10 을 기록.
--     과거/미래 날짜 일기는 저장만 하고 xp, streak, last_active_date 를 건드리지 않는다.
--   - 회수: 삭제하거나 날짜를 옮기는 일기의 xp_awarded 만큼 xp 를 줄인다. 0 미만으로는 내려가지 않는다. 스트릭은 되돌리지 않는다.
--   - 스트릭(서버 progress.nextStreak 와 같은 규칙, 지급할 때만 갱신):
--       last_active_date = 오늘      -> max(streak, 1)   (같은 날 두 번째)
--       last_active_date = 어제      -> streak + 1       (연속)
--       그 외(없음, 하루 이상 건너뜀) -> 1                (첫 지급, 끊김)
--     그리고 last_active_date = 오늘.
--   - level 컬럼은 건드리지 않는다. 서버는 읽을 때 xp 로 level 을 계산한다. (레벨 표를 SQL 에 복제하지 않기 위해)

-- 사용자 통계 행을 잠그고 돌려준다. 없으면 기본값으로 만든다.
-- 안 하면: 통계가 없는 신규 사용자의 첫 일기에서 XP 를 반영할 행이 없다.
create or replace function public.diary_lock_stats(p_user_id uuid)
returns public.user_stats
language plpgsql
set search_path = public
as $$
declare
  v_stats public.user_stats;
begin
  insert into public.user_stats (user_id) values (p_user_id) on conflict (user_id) do nothing;
  select * into v_stats from public.user_stats where user_id = p_user_id for update;
  return v_stats;
end;
$$;

-- 일기 행을 서버의 DiaryRow 모양(JSON)으로 바꾼다. 컬럼 이름은 diaryRepository.COLUMNS 와 같다. xp_awarded 는 내보내지 않는다.
create or replace function public.diary_to_json(d public.diaries)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'id', d.id,
    'date', d.date,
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

-- 일기 생성 + (조건이 맞으면) +10 지급
-- 반환: { diary, awarded, xp_before, xp_after, streak, last_active_date }
create or replace function public.create_diary(
  p_user_id uuid,
  p_date date,
  p_content text,
  p_mood text,
  p_source text,
  p_message_id uuid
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
    v_award := 10;
  end if;

  insert into public.diaries (user_id, date, content, mood, source, message_id, xp_awarded)
  values (p_user_id, p_date, p_content, p_mood, p_source, p_message_id, v_award)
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

-- 일기 삭제 + 받은 XP 회수. 내 일기가 없으면 { deleted: false } (서버가 404 로 바꾼다)
-- 반환: { deleted, revoked, xp_before, xp_after, streak, last_active_date }
create or replace function public.delete_diary(p_user_id uuid, p_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_stats public.user_stats;
  v_after public.user_stats;
  v_awarded int;
begin
  v_stats := public.diary_lock_stats(p_user_id);
  v_after := v_stats;

  delete from public.diaries where id = p_id and user_id = p_user_id returning xp_awarded into v_awarded;
  if not found then
    return jsonb_build_object(
      'deleted', false, 'revoked', 0,
      'xp_before', v_stats.xp, 'xp_after', v_stats.xp,
      'streak', v_stats.streak, 'last_active_date', v_stats.last_active_date
    );
  end if;

  if v_awarded > 0 then
    update public.user_stats
    set xp = greatest(0, xp - v_awarded)
    where user_id = p_user_id
    returning * into v_after;
  end if;

  return jsonb_build_object(
    'deleted', true,
    'revoked', v_stats.xp - v_after.xp,
    'xp_before', v_stats.xp,
    'xp_after', v_after.xp,
    'streak', v_after.streak,
    'last_active_date', v_after.last_active_date
  );
end;
$$;

-- 일기 수정(날짜 변경 포함). 서버가 날짜가 실제로 바뀔 때만 부른다.
-- p_patch 는 서버의 PATCH 컬럼 객체 그대로다: date, (선택) content, mood, analysis(null), analyzed_at(null).
--   content/mood 는 키가 있을 때만 바꾸고(mood 가 JSON null 이면 비움), analysis/analyzed_at 은 키가 있으면 null 로 초기화한다.
-- XP: 받은 일기의 날짜를 바꾸면 회수하고 xp_awarded 를 0 으로. 새 날짜가 오늘이고 그날 받은 일기가 없으면 다시 +10.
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
      v_award := 10;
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

-- 권한: service_role 만 실행. (revoke 를 빼먹으면 로그인한 사용자가 /rest/v1/rpc 로 직접 호출할 수 있다)
revoke all on function public.diary_lock_stats(uuid) from public, anon, authenticated;
revoke all on function public.diary_to_json(public.diaries) from public, anon, authenticated;
revoke all on function public.create_diary(uuid, date, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.delete_diary(uuid, uuid) from public, anon, authenticated;
revoke all on function public.move_diary_date(uuid, uuid, jsonb) from public, anon, authenticated;

grant execute on function public.diary_lock_stats(uuid) to service_role;
grant execute on function public.diary_to_json(public.diaries) to service_role;
grant execute on function public.create_diary(uuid, date, text, text, text, uuid) to service_role;
grant execute on function public.delete_diary(uuid, uuid) to service_role;
grant execute on function public.move_diary_date(uuid, uuid, jsonb) to service_role;

-- 실행 후 확인 (SELECT 만): service_role 외에 실행 권한이 있으면 안 된다. 결과에 anon, authenticated, PUBLIC 이 없어야 한다.
-- select p.proname, p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname in ('create_diary','delete_diary','move_diary_date','diary_lock_stats','diary_to_json');

-- 되돌리기 (주석 처리됨). 서버를 먼저 이전 버전으로 되돌린 뒤 실행할 것.
-- drop function if exists public.move_diary_date(uuid, uuid, jsonb);
-- drop function if exists public.delete_diary(uuid, uuid);
-- drop function if exists public.create_diary(uuid, date, text, text, text, uuid);
-- drop function if exists public.diary_to_json(public.diaries);
-- drop function if exists public.diary_lock_stats(uuid);
