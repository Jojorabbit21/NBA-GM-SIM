-- add_tactic_sliders_check.sql
-- [2026-12-09 라이브 적용] room_members.tactics 의 슬라이더 값 범위 검증.
--
-- 배경: 전술은 클라이언트가 room_members 를 직접 UPDATE 한다(saveMemberTactics). DB·경기 서버·엔진 어디에서도
--       슬라이더 범위를 자르지 않아서, REST 직접 호출로 offReb=100 같은 값을 넣으면 엔진이 그대로 계산에 썼다
--       (예: reboundLogic 의 (offReb - 5) * SLIDER_IMPACT). 적용 시점의 저장 값 4,352개는 모두 정상 범위였다.
-- 규칙: sliders / altSliders / clutchSliders 각각 — 알려진 16개 키는 숫자여야 하고 1~10 (pnrDefense 는 0~2).
--       정수 여부는 보지 않는다. 모르는 키는 통과시킨다(엔진이 읽지 않음).
-- ⚠️ 새 슬라이더를 추가하면 이 함수의 키 목록에도 추가할 것 — 안 하면 그 키는 검증 없이 저장된다.
--    서버(service_role)의 쓰기에도 적용된다(AI 전술 보정·드래프트 확정 시 최초 저장).

CREATE OR REPLACE FUNCTION public.tactic_sliders_valid(sliders jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
    select sliders is null or jsonb_typeof(sliders) = 'null' or (
        jsonb_typeof(sliders) = 'object'
        and not exists (
            select 1 from jsonb_each(sliders) e
            where e.key in ('pace','ballMovement','offReb','insideOut','pnrFreq','shot_3pt','shot_mid','shot_rim',
                            'defIntensity','helpDef','switchFreq','defReb','zoneFreq','pnrDefense','fullCourtPress','zoneUsage')
              and (
                   jsonb_typeof(e.value) <> 'number'
                or (e.key =  'pnrDefense' and (e.value #>> '{}')::numeric not between 0 and 2)
                or (e.key <> 'pnrDefense' and (e.value #>> '{}')::numeric not between 1 and 10)
              )
        )
    )
$function$;

ALTER TABLE public.room_members ADD CONSTRAINT room_members_tactic_sliders_check
  CHECK (public.tactic_sliders_valid(tactics -> 'sliders')
     AND public.tactic_sliders_valid(tactics -> 'altSliders')
     AND public.tactic_sliders_valid(tactics -> 'clutchSliders')) NOT VALID;
ALTER TABLE public.room_members VALIDATE CONSTRAINT room_members_tactic_sliders_check;

-- 롤백
-- ALTER TABLE public.room_members DROP CONSTRAINT room_members_tactic_sliders_check;
-- DROP FUNCTION public.tactic_sliders_valid(jsonb);
