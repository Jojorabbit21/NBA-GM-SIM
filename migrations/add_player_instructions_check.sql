-- ============================================================
-- [적용] 2026-12-05 Supabase MCP로 반영(사용자 확인 후). 적용할 때는 맨 앞에 `set local lock_timeout = '5s';`를 붙였다.
--   적용 후 확인: strip_players_from_tactics 는 더한 배열 항목을 빼면 적용 전 정의와 md5 가 같다(b912fb38…),
--   제약 2개 validated, 검증 20개 경우 통과, 기존 행 150 / 257 그대로.
-- 선수별 전술 지침(GameTactics.playerInstructions)의 저장 검증
--
-- 배경: 지침은 전술 JSON 안에 들어간다(room_members.tactics -> 'playerInstructions' = { 선수 ID: { 필드: 값 } }).
--   전술은 클라이언트가 room_members 를 직접 UPDATE 하고(saveMemberTactics), 어드민은 admin_save_member_tactics RPC 로 쓴다.
--   둘 다 테이블 제약을 지나므로, 기존 전술 검증(room_members_tactics_check — 2026-10-23)과 같은 자리인 CHECK 제약으로 막는다.
--   엔진은 곱셈에 쓰는 지침 값을 1 / -1 로만 읽지만(playerInstructions.ts step), 저장 단계에서도 모양과 범위를 거른다.
--
-- 규칙(types/tactics.ts PlayerInstruction 과 같아야 한다 — 필드를 늘리면 여기 목록도 같이 고칠 것):
--   - 없거나 null 이면 통과. 있으면 객체, 선수 30명까지.
--   - 키 = 선수 ID(영문·숫자·밑줄·하이픈 1~64자. 지금 쓰는 ID 는 전부 uuid).
--   - 값 = 객체. 필드는 usage, shotPass, catchShot, screen, rimDef, contest, pnrDef, help, steal 만.
--   - 필드 값은 숫자 -1 / 0 / 1. usage 만 -2(최소)까지.
--
-- 적용 전 확인(2026-12-05, 읽기 전용): room_members 150행·room_member_tactic_presets 257행 모두 playerInstructions 키가 없다 → 새 제약과 충돌 없음.
-- ============================================================

create or replace function public.player_instructions_valid(pi jsonb) returns boolean
language sql immutable set search_path = '' as $body$
  select pi is null or jsonb_typeof(pi) = 'null' or (
    jsonb_typeof(pi) = 'object'
    and (select count(*) from jsonb_object_keys(pi)) <= 30
    and not exists (
      select 1 from jsonb_each(pi) p
      where p.key !~ '^[A-Za-z0-9_-]{1,64}$'
         or case when jsonb_typeof(p.value) <> 'object' then true
                 else exists (
                   select 1 from jsonb_each(p.value) f
                   where f.key not in ('usage', 'shotPass', 'catchShot', 'screen', 'rimDef', 'contest', 'pnrDef', 'help', 'steal')
                      or case when jsonb_typeof(f.value) <> 'number' then true
                              else not ((f.value #>> '{}')::numeric in (-1, 0, 1) or (f.key = 'usage' and (f.value #>> '{}')::numeric = -2))
                         end
                 )
            end
    )
  )
$body$;

-- 기존 제약(room_members_tactics_check, room_member_tactic_presets_data_check)은 건드리지 않고 제약을 하나씩 더한다.
-- tactics / data 가 null 이거나 키가 없으면 -> 가 null 을 돌려주고 함수는 통과시킨다.
alter table public.room_members add constraint room_members_player_instructions_check
    check (public.player_instructions_valid(tactics -> 'playerInstructions'));

alter table public.room_member_tactic_presets add constraint room_member_tactic_presets_player_instructions_check
    check (public.player_instructions_valid(data -> 'playerInstructions'));

-- 트레이드·방출로 팀을 떠난 선수의 지침도 같이 지운다.
-- 베이스 = 2026-12-05 라이브 정의(pg_get_functiondef). 바꾼 것은 배열에 'playerInstructions' 를 더한 한 곳뿐이다.
CREATE OR REPLACE FUNCTION public.strip_players_from_tactics(t jsonb, ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
    r jsonb := t;
    k text;
BEGIN
    IF r IS NULL OR jsonb_typeof(r) <> 'object' THEN
        RETURN r;
    END IF;

    IF jsonb_typeof(r->'starters') = 'object' THEN
        r := jsonb_set(r, '{starters}', (
            SELECT coalesce(jsonb_object_agg(s.k, to_jsonb(CASE WHEN s.v = ANY(ids) THEN '' ELSE s.v END)), '{}'::jsonb)
            FROM jsonb_each_text(r->'starters') AS s(k, v)
        ));
    END IF;

    FOREACH k IN ARRAY ARRAY['rotationMap', 'minutesLimits', 'playerTactics', 'playerInstructions'] LOOP
        IF jsonb_typeof(r->k) = 'object' THEN
            r := jsonb_set(r, ARRAY[k], (r->k) - ids);
        END IF;
    END LOOP;

    IF (r->>'stopperId') = ANY(ids) THEN
        r := r - 'stopperId';
    END IF;

    IF r ? 'depthChart' THEN
        r := jsonb_set(r, '{depthChart}', public.strip_players_from_depth_chart(r->'depthChart', ids));
    END IF;

    RETURN r;
END;
$function$;

-- Rollback:
--   alter table public.room_members drop constraint room_members_player_instructions_check;
--   alter table public.room_member_tactic_presets drop constraint room_member_tactic_presets_player_instructions_check;
--   drop function public.player_instructions_valid(jsonb);
--   strip_players_from_tactics: 배열에서 'playerInstructions' 를 빼고 다시 CREATE OR REPLACE (나머지는 위 본문 그대로).
