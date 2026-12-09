-- add_user_permanent_ban.sql
-- [2026-12-09] 유저 영구 정지 + 정지된 이메일의 재가입 차단.
--
-- 구성
--   banned_users                 차단 목록. 계정이 삭제돼도 남는다. 일반 사용자는 읽지 못한다(RLS 켬·정책 없음).
--   normalize_email(text)        비교용 이메일 정규화 — 소문자, Gmail 은 점·+꼬리표 제거.
--   trg_block_banned_email()     auth.users INSERT / 이메일 변경 시 차단 목록에 있으면 거부.
--   admin_ban_user(uuid, text)   전역 관리자 전용. 차단 목록 등록 + auth.users.banned_until + 세션 삭제 + 참가 중인 팀 정리.
--   admin_unban_user(uuid)       정지 해제. 팀은 되돌리지 않는다.
--   admin_list_bans()            관리자 화면용 목록.
--
-- 팀 정리 규칙(리그 상태별): in_progress → AI 팀으로 전환(kick_member_to_ai), recruiting → 참가 취소(release_team),
--   drafting → 건드리지 않고 결과의 skipped 에 담는다(드래프트 도중 전환 불가), finished → 그대로 둔다.
-- 이미 발급된 접근 토큰은 만료(최대 1시간)까지 유효하지만, 세션이 지워져 갱신이 안 되고 팀도 없어 리그에서 할 수 있는 일이 없다.
-- ⚠️ auth.users 트리거는 모든 가입이 거친다. 이 함수가 예외를 내면 가입 전체가 막히므로 고칠 때 반드시 가입 테스트를 할 것.

CREATE TABLE IF NOT EXISTS public.banned_users (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     uuid,                       -- 정지 당시 계정 id. 계정이 삭제돼도 값은 남긴다(FK 없음)
    email       text NOT NULL,              -- 정지 당시 이메일 원문
    email_norm  text NOT NULL,              -- normalize_email(email)
    nickname    text,
    reason      text,
    banned_by   uuid,
    banned_at   timestamptz NOT NULL DEFAULT now(),
    lifted_by   uuid,
    lifted_at   timestamptz                 -- null = 정지 중
);
CREATE UNIQUE INDEX IF NOT EXISTS banned_users_active_email_idx ON public.banned_users (email_norm) WHERE lifted_at IS NULL;
CREATE INDEX IF NOT EXISTS banned_users_user_idx ON public.banned_users (user_id);
ALTER TABLE public.banned_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banned_users FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.normalize_email(p_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
    SELECT CASE
        WHEN p_email IS NULL OR position('@' in p_email) = 0 THEN lower(btrim(coalesce(p_email, '')))
        WHEN lower(split_part(btrim(p_email), '@', 2)) IN ('gmail.com', 'googlemail.com')
            THEN replace(split_part(lower(split_part(btrim(p_email), '@', 1)), '+', 1), '.', '') || '@gmail.com'
        ELSE lower(btrim(p_email))
    END
$function$;

CREATE OR REPLACE FUNCTION public.trg_block_banned_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF NEW.email IS NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
    IF EXISTS (
        SELECT 1 FROM banned_users b
        WHERE b.lifted_at IS NULL
          AND b.email_norm = normalize_email(NEW.email)
          AND b.user_id IS DISTINCT FROM NEW.id
    ) THEN
        RAISE EXCEPTION 'signup_blocked' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.trg_block_banned_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS block_banned_email ON auth.users;
CREATE TRIGGER block_banned_email
    BEFORE INSERT OR UPDATE OF email ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.trg_block_banned_email();

CREATE OR REPLACE FUNCTION public.admin_ban_user(p_user_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_uid      uuid := auth.uid();
    v_email    text;
    v_nick     text;
    v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
    r          record;
    v_ai       jsonb := '[]'::jsonb;
    v_left     jsonb := '[]'::jsonb;
    v_skipped  jsonb := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
    IF NOT public.is_global_admin() THEN RAISE EXCEPTION 'not_authorized'; END IF;
    IF p_user_id = v_uid THEN RAISE EXCEPTION 'cannot_ban_self'; END IF;
    IF char_length(coalesce(v_reason, '')) > 500 THEN RAISE EXCEPTION 'reason_too_long'; END IF;

    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
    IF EXISTS (SELECT 1 FROM profiles WHERE id = p_user_id AND is_admin) THEN RAISE EXCEPTION 'cannot_ban_admin'; END IF;
    IF EXISTS (SELECT 1 FROM banned_users WHERE user_id = p_user_id AND lifted_at IS NULL) THEN RAISE EXCEPTION 'already_banned'; END IF;

    SELECT nickname INTO v_nick FROM profiles WHERE id = p_user_id;

    INSERT INTO banned_users (user_id, email, email_norm, nickname, reason, banned_by)
    VALUES (p_user_id, coalesce(v_email, ''), normalize_email(v_email), v_nick, v_reason, v_uid);

    -- 로그인·토큰 갱신 차단(Supabase 기본 정지 필드) + 열려 있는 세션 제거
    UPDATE auth.users SET banned_until = now() + interval '100 years' WHERE id = p_user_id;
    DELETE FROM auth.sessions WHERE user_id = p_user_id;

    -- 참가 중인 팀 정리
    FOR r IN
        SELECT m.room_id, l.id AS league_id, l.name AS league_name, l.status
        FROM room_members m
        JOIN rooms rm   ON rm.id = m.room_id
        JOIN leagues l  ON l.id = rm.league_id
        WHERE m.user_id = p_user_id AND NOT coalesce(m.is_ai, false)
    LOOP
        IF r.status = 'in_progress' THEN
            IF EXISTS (SELECT 1 FROM league_teams WHERE room_id = r.room_id AND user_id = p_user_id) THEN
                PERFORM public.kick_member_to_ai(r.room_id, p_user_id);
                v_ai := v_ai || jsonb_build_object('league_id', r.league_id, 'name', r.league_name);
            ELSE
                PERFORM public.release_team(r.room_id, p_user_id);
                v_left := v_left || jsonb_build_object('league_id', r.league_id, 'name', r.league_name);
            END IF;
        ELSIF r.status = 'recruiting' THEN
            PERFORM public.release_team(r.room_id, p_user_id);
            v_left := v_left || jsonb_build_object('league_id', r.league_id, 'name', r.league_name);
        ELSIF r.status = 'drafting' THEN
            v_skipped := v_skipped || jsonb_build_object('league_id', r.league_id, 'name', r.league_name, 'status', r.status);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'user_id', p_user_id,
        'to_ai', v_ai, 'left', v_left, 'skipped', v_skipped,
        'admin_of', (SELECT coalesce(jsonb_agg(jsonb_build_object('league_id', id, 'name', name, 'status', status)), '[]'::jsonb)
                     FROM leagues WHERE admin_user_id = p_user_id AND status <> 'finished')
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_unban_user(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
    IF NOT public.is_global_admin() THEN RAISE EXCEPTION 'not_authorized'; END IF;

    UPDATE banned_users SET lifted_at = now(), lifted_by = auth.uid()
    WHERE user_id = p_user_id AND lifted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_banned'; END IF;

    UPDATE auth.users SET banned_until = NULL WHERE id = p_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_bans()
RETURNS TABLE (user_id uuid, email text, nickname text, reason text, banned_at timestamptz, account_exists boolean)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_global_admin() THEN RAISE EXCEPTION 'not_authorized'; END IF;
    RETURN QUERY
        SELECT b.user_id, b.email, b.nickname, b.reason, b.banned_at,
               EXISTS (SELECT 1 FROM auth.users u WHERE u.id = b.user_id)
        FROM banned_users b
        WHERE b.lifted_at IS NULL
        ORDER BY b.banned_at DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_ban_user(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_unban_user(uuid)     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_bans()          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ban_user(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unban_user(uuid)     TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_bans()          TO authenticated;

-- 롤백
-- DROP TRIGGER IF EXISTS block_banned_email ON auth.users;
-- UPDATE auth.users SET banned_until = NULL WHERE id IN (SELECT user_id FROM public.banned_users WHERE lifted_at IS NULL);
-- DROP FUNCTION public.admin_list_bans(); DROP FUNCTION public.admin_unban_user(uuid); DROP FUNCTION public.admin_ban_user(uuid, text);
-- DROP FUNCTION public.trg_block_banned_email(); DROP FUNCTION public.normalize_email(text); DROP TABLE public.banned_users;
