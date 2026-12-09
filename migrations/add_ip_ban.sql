-- Address (IP) ban: block every data-API request coming from a banned address.
-- Applied to live DB on 2026-12-09.
--
-- Enforcement point = PostgREST pre-request hook (runs before every REST/RPC call).
-- The caller address is read from 'cf-connecting-ip' (set by the edge, cannot be supplied by the
-- client; a request that sends it is rejected upstream). The FIRST element of 'x-forwarded-for' is
-- client-controlled and must not be used.
--
-- Not covered: the auth endpoints (a banned address can still sign in, but gets no data),
-- Realtime, and the Fly server's own endpoints.

-- ---------------------------------------------------------------------------------------------
-- 1. Address key: IPv4 as-is, IPv6 reduced to its /64 network (same rule as account_ip_log)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ip_key(p_ip inet)
RETURNS inet
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE WHEN family(p_ip) = 6 THEN network(set_masklen(p_ip, 64))::inet ELSE host(p_ip)::inet END
$function$;

CREATE OR REPLACE FUNCTION public.ip_key_text(p_key inet)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE WHEN family(p_key) = 6 THEN text(p_key) ELSE host(p_key) END
$function$;

-- ---------------------------------------------------------------------------------------------
-- 2. Table
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.banned_ips (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip_key    inet        NOT NULL,
  reason    text,
  banned_by uuid,
  banned_at timestamptz NOT NULL DEFAULT now(),
  lifted_by uuid,
  lifted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS banned_ips_active_key ON public.banned_ips (ip_key) WHERE lifted_at IS NULL;
ALTER TABLE public.banned_ips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banned_ips FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Caller address + pre-request hook
-- ---------------------------------------------------------------------------------------------
-- NULL when the header is missing or unparsable. Never raises.
CREATE OR REPLACE FUNCTION public.request_ip_key()
RETURNS inet
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_headers json;
  v_raw text;
BEGIN
  v_headers := nullif(current_setting('request.headers', true), '')::json;
  IF v_headers IS NULL THEN RETURN NULL; END IF;
  v_raw := nullif(btrim(v_headers->>'cf-connecting-ip'), '');
  IF v_raw IS NULL THEN
    -- fallback: LAST element of x-forwarded-for (the one appended by the edge)
    v_raw := nullif(btrim(reverse(split_part(reverse(coalesce(v_headers->>'x-forwarded-for', '')), ',', 1))), '');
  END IF;
  IF v_raw IS NULL THEN RETURN NULL; END IF;
  RETURN ip_key(v_raw::inet);
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;

-- Fails open on anything unexpected: a bug here must never take the API down.
CREATE OR REPLACE FUNCTION public.check_request()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_key inet;
  v_blocked boolean := false;
BEGIN
  BEGIN
    -- fast path: nothing is banned
    IF NOT EXISTS (SELECT 1 FROM banned_ips WHERE lifted_at IS NULL) THEN RETURN; END IF;
    -- server-side callers (Fly) are never subject to this
    IF coalesce(nullif(current_setting('request.jwt.claims', true), '')::json->>'role', '') = 'service_role' THEN RETURN; END IF;
    v_key := request_ip_key();
    IF v_key IS NULL THEN RETURN; END IF;
    v_blocked := EXISTS (SELECT 1 FROM banned_ips WHERE ip_key = v_key AND lifted_at IS NULL)
                 AND NOT coalesce(is_global_admin(), false);   -- an admin must always be able to lift a ban
  EXCEPTION WHEN OTHERS THEN
    RETURN;
  END;
  IF v_blocked THEN
    RAISE sqlstate 'PT403' USING message = 'access_blocked', detail = 'This address is blocked.';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.check_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_request() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_ip_key() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 4. Admin RPCs (global admin only)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_ip_bans()
RETURNS TABLE (id bigint, ip text, reason text, banned_at timestamptz, account_count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT is_global_admin() THEN RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT b.id, ip_key_text(b.ip_key), b.reason, b.banned_at,
         (SELECT count(DISTINCT l.user_id)::int FROM account_ip_log l WHERE l.ip_key = b.ip_key)
  FROM banned_ips b
  WHERE b.lifted_at IS NULL
  ORDER BY b.banned_at DESC;
END;
$function$;

-- Returns {id, ip, account_count}. account_count = accounts seen on that address in the last 90 days.
CREATE OR REPLACE FUNCTION public.admin_ban_ip(p_ip text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_key inet;
  v_id  bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT is_global_admin() THEN RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501'; END IF;
  BEGIN
    v_key := ip_key(btrim(p_ip)::inet);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'invalid_ip';
  END;
  IF v_key IS NULL THEN RAISE EXCEPTION 'invalid_ip'; END IF;
  IF v_key = request_ip_key() THEN RAISE EXCEPTION 'cannot_ban_own_ip'; END IF;
  IF EXISTS (SELECT 1 FROM banned_ips WHERE ip_key = v_key AND lifted_at IS NULL) THEN RAISE EXCEPTION 'already_banned'; END IF;

  INSERT INTO banned_ips (ip_key, reason, banned_by)
  VALUES (v_key, nullif(btrim(p_reason), ''), auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'ip', ip_key_text(v_key),
    'account_count', (SELECT count(DISTINCT user_id) FROM account_ip_log WHERE ip_key = v_key));
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_unban_ip(p_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT is_global_admin() THEN RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501'; END IF;
  UPDATE banned_ips SET lifted_at = now(), lifted_by = auth.uid() WHERE id = p_id AND lifted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_banned'; END IF;
END;
$function$;

-- Addresses one account was seen on (last 90 days), with how many OTHER accounts share each.
CREATE OR REPLACE FUNCTION public.admin_list_user_ips(p_user_id uuid)
RETURNS TABLE (ip text, first_seen timestamptz, last_seen timestamptz, other_accounts integer, banned boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT is_global_admin() THEN RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT ip_key_text(l.ip_key), l.first_seen, l.last_seen,
         (SELECT count(DISTINCT o.user_id)::int FROM account_ip_log o WHERE o.ip_key = l.ip_key AND o.user_id <> l.user_id),
         EXISTS (SELECT 1 FROM banned_ips b WHERE b.ip_key = l.ip_key AND b.lifted_at IS NULL)
  FROM account_ip_log l
  WHERE l.user_id = p_user_id
  ORDER BY l.last_seen DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_ip_bans() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_ban_ip(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_unban_ip(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_user_ips(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_ip_bans() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ban_ip(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unban_ip(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_user_ips(uuid) TO authenticated;

-- Per-account last activity + last address + device label, for the admin user list.
-- Needs ua_label() from add_suspicious_account_pipeline.sql.
-- last_active_at = latest of last sign-in / session refresh / logged address sighting.
CREATE OR REPLACE FUNCTION public.admin_list_user_access()
RETURNS TABLE (user_id uuid, last_active_at timestamptz, last_ip text, other_accounts integer, ip_banned boolean, device text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT is_global_admin() THEN RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH sess AS (
    SELECT DISTINCT ON (s.user_id) s.user_id,
           coalesce(s.refreshed_at AT TIME ZONE 'UTC', s.updated_at, s.created_at) AS seen,
           ip_key(s.ip) AS k, nullif(s.user_agent, '') AS ua
    FROM auth.sessions s
    ORDER BY s.user_id, coalesce(s.refreshed_at AT TIME ZONE 'UTC', s.updated_at, s.created_at) DESC
  ),
  logged AS (
    SELECT DISTINCT ON (l.user_id) l.user_id, l.last_seen AS seen, l.ip_key AS k, l.user_agent AS ua
    FROM account_ip_log l
    ORDER BY l.user_id, l.last_seen DESC
  ),
  merged AS (
    SELECT u.id AS uid,
           nullif(greatest(coalesce(u.last_sign_in_at, '-infinity'), coalesce(se.seen, '-infinity'), coalesce(lo.seen, '-infinity')), '-infinity') AS seen,
           coalesce(se.k, lo.k) AS k,
           coalesce(se.ua, lo.ua) AS ua
    FROM auth.users u
    LEFT JOIN sess se ON se.user_id = u.id
    LEFT JOIN logged lo ON lo.user_id = u.id
  )
  SELECT m.uid, m.seen, ip_key_text(m.k),
         CASE WHEN m.k IS NULL THEN 0 ELSE (
           SELECT count(DISTINCT x.user_id)::int FROM (
             SELECT l.user_id FROM account_ip_log l WHERE l.ip_key = m.k
             UNION SELECT s.user_id FROM auth.sessions s WHERE s.ip IS NOT NULL AND ip_key(s.ip) = m.k
           ) x WHERE x.user_id <> m.uid) END,
         m.k IS NOT NULL AND EXISTS (SELECT 1 FROM banned_ips b WHERE b.ip_key = m.k AND b.lifted_at IS NULL),
         ua_label(m.ua)
  FROM merged m;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_list_user_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_user_access() TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Turn the hook on
-- ---------------------------------------------------------------------------------------------
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.check_request';
NOTIFY pgrst, 'reload config';

-- ---------------------------------------------------------------------------------------------
-- Rollback (step 1 alone restores the previous behaviour immediately)
-- ---------------------------------------------------------------------------------------------
-- ALTER ROLE authenticator RESET pgrst.db_pre_request;
-- NOTIFY pgrst, 'reload config';
-- DROP FUNCTION IF EXISTS public.admin_list_user_access();
-- DROP FUNCTION IF EXISTS public.admin_list_user_ips(uuid);
-- DROP FUNCTION IF EXISTS public.admin_unban_ip(bigint);
-- DROP FUNCTION IF EXISTS public.admin_ban_ip(text, text);
-- DROP FUNCTION IF EXISTS public.admin_list_ip_bans();
-- DROP FUNCTION IF EXISTS public.check_request();
-- DROP FUNCTION IF EXISTS public.request_ip_key();
-- DROP TABLE IF EXISTS public.banned_ips;
-- DROP FUNCTION IF EXISTS public.ip_key_text(inet);
-- DROP FUNCTION IF EXISTS public.ip_key(inet);
