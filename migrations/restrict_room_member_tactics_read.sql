-- restrict_room_member_tactics_read.sql
-- [2026-12-09] 다른 팀의 전술·뎁스차트를 방 멤버가 읽지 못하게 한다.
--
-- 배경: rm_select 정책은 방 멤버(모집·드래프트 단계는 비로그인 포함)에게 room_members 전 행을 컬럼 제한 없이
--       내준다. 한 참가자가 REST를 직접 불러 29개 상대 팀의 tactics/depth_chart 를 받아 상대별 시뮬에 썼다.
-- 방식: 행 정책은 그대로 두고 컬럼 권한으로 막는다. 전술은 SECURITY DEFINER RPC 로만 읽는다
--       (본인 행 + 리그 관리자는 방 전체). 쓰기(본인 UPDATE, admin_save_member_tactics)는 그대로다.
--
-- ⚠️ 두 단계로 나눠 적용한다.
--   1단계(이 파일 위쪽): RPC 추가만 — 기존 클라이언트에 영향 없음. 새 클라이언트 배포 전에 먼저 적용.
--   2단계(이 파일 아래쪽): 컬럼 SELECT 권한 회수 — 옛 클라이언트의 select('*') 는 42501 로 실패한다.
--                          새 클라이언트가 배포되고 접속자가 새로고침한 뒤에 적용.

-- ───────────────────────── 1단계: 읽기 RPC ─────────────────────────
CREATE OR REPLACE FUNCTION public.get_room_member_tactics(p_room_id uuid)
RETURNS TABLE (user_id uuid, tactics jsonb, depth_chart jsonb)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
    SELECT m.user_id, m.tactics, m.depth_chart
    FROM room_members m
    WHERE m.room_id = p_room_id
      AND auth.uid() IS NOT NULL
      AND (m.user_id = auth.uid() OR caller_is_room_admin(p_room_id))
$function$;

REVOKE ALL ON FUNCTION public.get_room_member_tactics(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_room_member_tactics(uuid) TO authenticated, service_role;

-- ───────────────────────── 2단계: 컬럼 권한 회수 (2026-12-09 라이브 적용) ─────────────────────────
-- 테이블 단위 SELECT 를 거두고 공개 컬럼만 다시 준다. tactics, depth_chart, ai_gm_personality, ai_gm_sliders 제외.
-- Realtime(postgres_changes)도 SELECT 권한이 없는 컬럼은 payload 에서 뺀다.
--
REVOKE SELECT ON public.room_members FROM anon, authenticated;
GRANT SELECT (room_id, user_id, team_id, team_name, team_abbr,
              team_color_primary, team_color_secondary, team_color_text,
              depth_preset_slot, team_preset_slot, is_ai, joined_at)
    ON public.room_members TO anon, authenticated;

-- ───────────────────────── 롤백 ─────────────────────────
-- GRANT SELECT ON public.room_members TO anon, authenticated;
-- DROP FUNCTION IF EXISTS public.get_room_member_tactics(uuid);
