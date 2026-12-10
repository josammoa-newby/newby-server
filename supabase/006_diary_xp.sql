-- Newby: 일기 XP 지급 기록 (diaries.xp_awarded)
-- Supabase SQL Editor 에서 실행합니다. (여러 번 실행해도 안전하도록 작성)
--
-- 목적: "이 일기가 경험치(+10)를 받았는지"를 일기에 기록한다. 이후 PR 에서 서버가 이 값으로
--       지급(하루 1회), 회수(받은 일기를 지울 때만), 날짜 변경 처리를 한다.
--       이 파일은 컬럼과 인덱스만 만들며, 서버 코드가 이 컬럼을 모르는 상태에서도 그대로 동작한다.
--
-- 실행 순서 (한 번에 전체를 실행하지 말고 단계별로 나눠서 실행할 것)
--   0단계  백업            -> 결과 행 수 확인
--   1단계  사전 점검       -> SELECT 결과를 눈으로 확인 (이상하면 중단)
--   2~4단계 컬럼, 백필, 인덱스 -> 한 번에 실행 (begin ~ commit)
--   5단계  사후 검증       -> 첫 번째 쿼리 결과가 0건이어야 함
--   6단계  되돌리기        -> 주석 처리됨. 문제가 있을 때만 주석을 풀고 실행
-- 이 파일을 적용하는 서버 코드(PR2)는 이 마이그레이션이 끝난 뒤에 배포한다.
-- 백필 중에 새로 쓰인 일기는 xp_awarded 가 0 으로 남을 수 있으니 사용자가 적은 시간에 실행한다.

-- ===========================================================================
-- 0단계. 실행 전 백업
-- 무엇을: diaries, user_stats 를 날짜가 들어간 이름의 테이블로 복사한다.
-- 안 하면: 백필이나 이후 작업이 잘못됐을 때 원래 값을 복구할 방법이 없다.
-- 이미 같은 이름의 백업이 있으면 건너뛴다(덮어쓰지 않음). 다시 백업하려면 이름의 날짜를 바꿔라.
-- 백업 테이블은 RLS 를 켜서 anon/authenticated 가 API 로 읽지 못하게 한다. (정책 없음 = 서버 service role 만 접근)
-- 확인이 끝나면 백업은 지워도 된다: drop table public.diaries_backup_20261210, public.user_stats_backup_20261210;
-- ===========================================================================
create table if not exists public.diaries_backup_20261210 as
  select * from public.diaries;
create table if not exists public.user_stats_backup_20261210 as
  select * from public.user_stats;
alter table public.diaries_backup_20261210 enable row level security;
alter table public.user_stats_backup_20261210 enable row level security;

-- 확인: 원본과 백업의 행 수가 같아야 한다.
select
  (select count(*) from public.diaries) as diaries,
  (select count(*) from public.diaries_backup_20261210) as diaries_backup,
  (select count(*) from public.user_stats) as user_stats,
  (select count(*) from public.user_stats_backup_20261210) as user_stats_backup;

-- ===========================================================================
-- 1단계. 실행 전 읽기 전용 점검 (SELECT 만, 데이터를 바꾸지 않는다)
-- ===========================================================================

-- 1-1. 사용자별 예상 XP 와 실제 XP 비교
-- 무엇을: (일기가 있는 날 수 x 10) + (완료한 미션 xp 합) 을 user_stats.xp 와 나란히 보여준다.
-- 안 하면: 백필 규칙("그날 첫 일기에 10")이 실제 지급 이력과 얼마나 맞는지 모른 채 진행하게 된다.
-- 읽는 법: diff 가 0 에 가까우면 이력과 규칙이 맞는다. 큰 사용자는 일기 삭제 후 회수 누락,
--          일기·미션 삭제, 지급 실패, 0 미만 방지(경험치는 0 아래로 안 내려감) 등의 영향일 수 있다.
--          diff 는 참고용이다. 큰 사용자가 있어도 아래 백필은 안전하게 동작하며, 중단 여부는 직접 판단한다.
select
  coalesce(d.user_id, m.user_id, s.user_id) as user_id,
  coalesce(d.diary_days, 0) as diary_days,
  coalesce(d.diary_days, 0) * 10 as expected_diary_xp,
  coalesce(m.mission_xp, 0) as expected_mission_xp,
  coalesce(d.diary_days, 0) * 10 + coalesce(m.mission_xp, 0) as expected_xp,
  coalesce(s.xp, 0) as actual_xp,
  coalesce(s.xp, 0) - (coalesce(d.diary_days, 0) * 10 + coalesce(m.mission_xp, 0)) as diff
from (
  select user_id, count(distinct date) as diary_days
  from public.diaries
  group by user_id
) d
full join (
  select user_id, sum(xp) as mission_xp
  from public.missions
  where done
  group by user_id
) m on m.user_id = d.user_id
full join public.user_stats s on s.user_id = coalesce(d.user_id, m.user_id)
order by abs(coalesce(s.xp, 0) - (coalesce(d.diary_days, 0) * 10 + coalesce(m.mission_xp, 0))) desc;

-- 1-2. message_id 가 중복된 일기 (PR3 의 (user_id, message_id) 유니크 인덱스 준비용)
-- 무엇을: 같은 사용자가 같은 AI 메시지로 일기를 여러 번 저장한 경우를 찾는다.
-- 안 하면: PR3 에서 유니크 인덱스를 만들 때 중복 때문에 실패한다. 이번 마이그레이션에서는 인덱스를 만들지 않는다.
select user_id, message_id, count(*) as cnt, array_agg(id order by created_at) as diary_ids
from public.diaries
where message_id is not null
group by user_id, message_id
having count(*) > 1
order by cnt desc;

-- ===========================================================================
-- 2~4단계. 컬럼 추가, 백필, 유니크 인덱스 (한 트랜잭션)
-- 순서가 중요하다: 인덱스는 반드시 백필 뒤에 만든다.
-- ===========================================================================
begin;

-- 2단계. 컬럼 추가
-- 무엇을: diaries.xp_awarded(받은 XP, 기본 0)와 0 이상 제약을 추가한다.
-- 안 하면: 서버가 일기별 지급 여부를 기록할 곳이 없다.
alter table public.diaries
  add column if not exists xp_awarded int not null default 0;

alter table public.diaries drop constraint if exists diaries_xp_awarded_check;
alter table public.diaries
  add constraint diaries_xp_awarded_check check (xp_awarded >= 0);

-- 3단계. 백필
-- 무엇을: 사용자와 날짜별로 가장 먼저 만든 일기에 xp_awarded = 10 을 기록한다.
--         현재 서버 코드는 날짜와 무관하게 "그날 첫 일기"에 +10 을 줬으므로 모든 날짜가 대상이다.
--         이미 값이 있는 행(xp_awarded > 0)은 건드리지 않고, 그날 이미 받은 일기가 있으면 그날은 건너뛴다.
-- 안 하면: 기존 일기가 전부 "XP 를 못 받은 일기"로 취급돼 이후 삭제해도 회수되지 않고,
--          오늘 첫 일기를 지웠다 다시 쓰면 한 번 더 받을 수 있다.
-- updated_at 트리거를 잠시 끈다: 켜 둔 채 update 하면 모든 일기의 updated_at 이 지금 시각으로 바뀌어
--          API 의 updatedAt 이 왜곡된다. (트랜잭션 안이라 실패하면 트리거 상태도 함께 롤백된다)
alter table public.diaries disable trigger diaries_set_updated_at;

with first_per_day as (
  select distinct on (user_id, date) id, user_id, date
  from public.diaries
  order by user_id, date, created_at, id
)
update public.diaries d
set xp_awarded = 10
from first_per_day f
where d.id = f.id
  and d.xp_awarded = 0
  and not exists (
    select 1 from public.diaries x
    where x.user_id = f.user_id and x.date = f.date and x.xp_awarded > 0
  );

alter table public.diaries enable trigger diaries_set_updated_at;

-- 4단계. 유니크 인덱스
-- 무엇을: 사용자와 날짜별로 xp_awarded > 0 인 일기는 하나만 허용한다. (0 은 제외하는 부분 인덱스)
-- 안 하면: 서버가 동시에 두 요청을 처리할 때 같은 날 두 번 지급되는 것을 DB 가 막아주지 못한다.
create unique index if not exists diaries_user_date_xp_uniq
  on public.diaries (user_id, date)
  where xp_awarded > 0;

commit;

-- ===========================================================================
-- 5단계. 실행 후 검증 (SELECT 만)
-- ===========================================================================

-- 5-1. 사용자와 날짜별로 xp_awarded > 0 인 일기가 2개 이상인 행. 0건이어야 한다.
select user_id, date, count(*) as awarded_diaries
from public.diaries
where xp_awarded > 0
group by user_id, date
having count(*) > 1;

-- 5-2. xp_awarded 값별 일기 수. 값은 0 과 10 만 나와야 하고, 10 의 수는 "일기가 있는 (사용자, 날짜) 쌍" 의 수와 같아야 한다.
select xp_awarded, count(*) as diaries
from public.diaries
group by xp_awarded
order by xp_awarded;

select count(*) as user_date_pairs
from (select distinct user_id, date from public.diaries) t;

-- ===========================================================================
-- 6단계. 되돌리기 (주석 처리됨. 문제가 있을 때만 주석을 풀어 실행)
-- 무엇을: 인덱스, 제약, 컬럼을 제거해 이 마이그레이션 이전 상태로 돌린다. 일기와 user_stats 데이터는 그대로다.
-- 서버가 이 컬럼을 쓰는 코드(PR2 이후)를 배포한 뒤에는 서버를 먼저 되돌려야 한다. 아니면 서버가 컬럼 없음 오류를 낸다.
-- 데이터까지 원래대로 복구하려면 0단계 백업 테이블에서 복원한다.
-- ===========================================================================
-- drop index if exists public.diaries_user_date_xp_uniq;
-- alter table public.diaries drop constraint if exists diaries_xp_awarded_check;
-- alter table public.diaries drop column if exists xp_awarded;
