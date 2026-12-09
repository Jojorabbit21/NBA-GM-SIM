-- Suspicious multi-account pipeline: collect -> match -> review queue -> admin alert.
-- Applied to live DB on 2026-12-09.
--
-- Everything runs inside the database (pg_cron + pg_net); no trigger is placed on auth tables,
-- so the login path is untouched. The Discord webhook URL lives in Vault under the name
-- 'discord_admin_webhook' and must never be written to this file.

-- ---------------------------------------------------------------------------------------------
-- 1. Collect: which account was seen on which address
-- ---------------------------------------------------------------------------------------------
-- ip_key: IPv4 as-is, IPv6 reduced to its /64 network (devices in one household differ below /64).
CREATE TABLE IF NOT EXISTS public.account_ip_log (
  user_id    uuid        NOT NULL,
  ip_key     inet        NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now(),
  user_agent text,          -- browser info last seen for this account on this address
  PRIMARY KEY (user_id, ip_key)
);
ALTER TABLE public.account_ip_log ADD COLUMN IF NOT EXISTS user_agent text;
CREATE INDEX IF NOT EXISTS account_ip_log_ip_key_idx ON public.account_ip_log (ip_key);
ALTER TABLE public.account_ip_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_ip_log FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Review queue: one row per account pair
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.suspicious_account_cases (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_a           uuid        NOT NULL,
  user_b           uuid        NOT NULL,
  risk             text        NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  status           text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'cleared', 'actioned')),
  shared_ip_count  integer     NOT NULL DEFAULT 0,
  -- [{room_id, league, team_a, team_b, trades}] : rooms where both accounts run a team
  shared_rooms     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  first_detected_at timestamptz NOT NULL DEFAULT now(),
  last_detected_at  timestamptz NOT NULL DEFAULT now(),
  notified_risk    text,
  notified_at      timestamptz,
  note             text,
  resolved_by      uuid,
  resolved_at      timestamptz,
  CONSTRAINT suspicious_account_cases_pair_order CHECK (user_a < user_b),
  CONSTRAINT suspicious_account_cases_pair_unique UNIQUE (user_a, user_b)
);
ALTER TABLE public.suspicious_account_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.suspicious_account_cases FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Alert: post to the admin-only Discord channel
-- ---------------------------------------------------------------------------------------------
-- Returns the pg_net request id, or NULL when the secret is missing. Never raises.
CREATE OR REPLACE FUNCTION public.security_notify_discord(p_content text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_url text;
  v_id  bigint;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'discord_admin_webhook';
  IF v_url IS NULL OR v_url = '' THEN
    RETURN NULL;
  END IF;
  SELECT net.http_post(
    url     := v_url,
    body    := jsonb_build_object('content', left(p_content, 1900), 'allowed_mentions', jsonb_build_object('parse', '[]'::jsonb)),
    headers := '{"Content-Type": "application/json"}'::jsonb
  ) INTO v_id;
  RETURN v_id;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.security_notify_discord(text) FROM PUBLIC, anon, authenticated;

-- Browser info -> short label, e.g. 'Windows Chrome 155'. Non-browser clients show their raw name.
CREATE OR REPLACE FUNCTION public.ua_label(p_ua text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_ua IS NULL OR btrim(p_ua) = '' THEN NULL
    WHEN p_ua !~ 'Mozilla/' THEN left(p_ua, 40)
    ELSE
      (CASE WHEN p_ua ~ 'iPhone' THEN 'iPhone' WHEN p_ua ~ 'iPad' THEN 'iPad' WHEN p_ua ~ 'Android' THEN 'Android'
            WHEN p_ua ~ 'Windows' THEN 'Windows' WHEN p_ua ~ 'CrOS' THEN 'ChromeOS'
            WHEN p_ua ~ 'Mac OS X|Macintosh' THEN 'macOS' WHEN p_ua ~ 'Linux' THEN 'Linux' ELSE '기타' END)
      || ' ' ||
      (CASE WHEN p_ua ~ 'Edg[A-Za-z]*/'    THEN 'Edge ' || coalesce(substring(p_ua from 'Edg[A-Za-z]*/(\d+)'), '')
            WHEN p_ua ~ 'OPR/'             THEN 'Opera ' || coalesce(substring(p_ua from 'OPR/(\d+)'), '')
            WHEN p_ua ~ 'SamsungBrowser/'  THEN 'Samsung Internet ' || coalesce(substring(p_ua from 'SamsungBrowser/(\d+)'), '')
            WHEN p_ua ~ 'Whale/'           THEN 'Whale ' || coalesce(substring(p_ua from 'Whale/(\d+)'), '')
            WHEN p_ua ~ 'KAKAOTALK'        THEN 'KakaoTalk'
            WHEN p_ua ~ 'NAVER\('          THEN 'Naver'
            WHEN p_ua ~ 'CriOS/'           THEN 'Chrome ' || coalesce(substring(p_ua from 'CriOS/(\d+)'), '')
            WHEN p_ua ~ 'FxiOS/|Firefox/'  THEN 'Firefox ' || coalesce(substring(p_ua from '(?:FxiOS|Firefox)/(\d+)'), '')
            WHEN p_ua ~ 'Chrome/'          THEN 'Chrome ' || coalesce(substring(p_ua from 'Chrome/(\d+)'), '')
            WHEN p_ua ~ 'Version/.*Safari' THEN 'Safari ' || coalesce(substring(p_ua from 'Version/(\d+)'), '')
            ELSE '기타 브라우저' END)
  END
$function$;

-- Browser info of each account of a pair, taken from the address(es) they share.
CREATE OR REPLACE FUNCTION public.security_case_devices(p_a uuid, p_b uuid)
RETURNS TABLE (ua_a text, ua_b text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT
    (SELECT l.user_agent FROM account_ip_log l
      WHERE l.user_id = p_a AND l.user_agent IS NOT NULL
        AND EXISTS (SELECT 1 FROM account_ip_log o WHERE o.user_id = p_b AND o.ip_key = l.ip_key)
      ORDER BY l.last_seen DESC LIMIT 1),
    (SELECT l.user_agent FROM account_ip_log l
      WHERE l.user_id = p_b AND l.user_agent IS NOT NULL
        AND EXISTS (SELECT 1 FROM account_ip_log o WHERE o.user_id = p_a AND o.ip_key = l.ip_key)
      ORDER BY l.last_seen DESC LIMIT 1)
$function$;
REVOKE ALL ON FUNCTION public.security_case_devices(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- One line per case. No address, e-mail or real name goes out.
-- Browser info is appended as supporting evidence (identical strings are common, so it is a hint, not proof).
CREATE OR REPLACE FUNCTION public.security_case_line(c public.suspicious_account_cases)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT format('[%s] 의심 계정 #%s — %s',
    CASE c.risk WHEN 'high' THEN '높음' WHEN 'medium' THEN '중간' ELSE '낮음' END,
    c.id,
    coalesce((
      SELECT string_agg(
        format('%s · %s ↔ %s%s',
          coalesce(r->>'league', '리그'),
          r->>'team_a', r->>'team_b',
          CASE WHEN (r->>'trades')::int > 0 THEN format(' · 상호 트레이드 %s건', r->>'trades') ELSE '' END),
        ' / ')
      FROM jsonb_array_elements(c.shared_rooms) r
    ), '같은 리그 아님'))
  || coalesce((
      SELECT CASE
        WHEN d.ua_a IS NULL AND d.ua_b IS NULL THEN ''
        WHEN d.ua_a = d.ua_b THEN ' · 브라우저 정보 일치(' || ua_label(d.ua_a) || ')'
        ELSE ' · 기기 ' || coalesce(ua_label(d.ua_a), '?') || ' / ' || coalesce(ua_label(d.ua_b), '?')
      END
      FROM security_case_devices(c.user_a, c.user_b) d
    ), '')
$function$;
REVOKE ALL ON FUNCTION public.security_case_line(public.suspicious_account_cases) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Scan (every 5 minutes): collect, match, queue, alert on new 'high'
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.security_scan_accounts()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_case   public.suspicious_account_cases;
  v_sent   integer := 0;
BEGIN
  -- collect
  INSERT INTO account_ip_log (user_id, ip_key, first_seen, last_seen, user_agent)
  SELECT s.user_id,
         CASE WHEN family(s.ip) = 6 THEN network(set_masklen(s.ip, 64))::inet ELSE host(s.ip)::inet END,
         min(s.created_at),
         max(coalesce(s.refreshed_at AT TIME ZONE 'UTC', s.updated_at, s.created_at)),
         (array_agg(nullif(s.user_agent, '') ORDER BY coalesce(s.refreshed_at AT TIME ZONE 'UTC', s.updated_at, s.created_at) DESC))[1]
  FROM auth.sessions s
  WHERE s.ip IS NOT NULL
  GROUP BY 1, 2
  ON CONFLICT (user_id, ip_key) DO UPDATE
    SET user_agent = CASE WHEN EXCLUDED.last_seen >= account_ip_log.last_seen
                          THEN coalesce(EXCLUDED.user_agent, account_ip_log.user_agent)
                          ELSE account_ip_log.user_agent END,
        last_seen = greatest(account_ip_log.last_seen, EXCLUDED.last_seen);

  -- retention: 90 days
  DELETE FROM account_ip_log WHERE last_seen < now() - interval '90 days';

  -- match + queue
  WITH pairs AS (
    SELECT a.user_id AS ua, b.user_id AS ub, count(*)::int AS n
    FROM account_ip_log a
    JOIN account_ip_log b ON a.ip_key = b.ip_key AND a.user_id < b.user_id
    GROUP BY 1, 2
  ),
  ctx AS (
    SELECT p.ua, p.ub,
           jsonb_agg(jsonb_build_object(
             'room_id', ta.room_id,
             'league',  l.name,
             'team_a',  ta.team_abbr,
             'team_b',  tb.team_abbr,
             'trades',  (SELECT count(*) FROM league_trade_offers o
                         WHERE o.room_id = ta.room_id AND o.status = 'accepted'
                           AND ((o.from_team_id = ta.id AND o.to_team_id = tb.id)
                             OR (o.from_team_id = tb.id AND o.to_team_id = ta.id)))
           )) AS rooms,
           bool_or(EXISTS (SELECT 1 FROM league_trade_offers o
                           WHERE o.room_id = ta.room_id AND o.status = 'accepted'
                             AND ((o.from_team_id = ta.id AND o.to_team_id = tb.id)
                               OR (o.from_team_id = tb.id AND o.to_team_id = ta.id)))) AS traded
    FROM pairs p
    JOIN league_teams ta ON ta.user_id = p.ua AND NOT coalesce(ta.is_ai, false)
    JOIN league_teams tb ON tb.user_id = p.ub AND tb.room_id = ta.room_id AND NOT coalesce(tb.is_ai, false)
    JOIN rooms r ON r.id = ta.room_id
    LEFT JOIN leagues l ON l.id = r.league_id
    GROUP BY 1, 2
  )
  INSERT INTO suspicious_account_cases (user_a, user_b, risk, shared_ip_count, shared_rooms)
  SELECT p.ua, p.ub,
         CASE WHEN c.traded THEN 'high' WHEN c.rooms IS NOT NULL THEN 'medium' ELSE 'low' END,
         p.n,
         coalesce(c.rooms, '[]'::jsonb)
  FROM pairs p
  LEFT JOIN ctx c ON c.ua = p.ua AND c.ub = p.ub
  ON CONFLICT (user_a, user_b) DO UPDATE
    SET risk = EXCLUDED.risk,
        shared_ip_count = EXCLUDED.shared_ip_count,
        shared_rooms = EXCLUDED.shared_rooms,
        last_detected_at = now();

  -- alert: pending 'high' cases not yet announced as 'high' (once per case)
  FOR v_case IN
    SELECT * FROM suspicious_account_cases
    WHERE status = 'pending' AND risk = 'high' AND notified_risk IS DISTINCT FROM 'high'
    ORDER BY id
    LIMIT 10
  LOOP
    IF security_notify_discord('🔴 ' || security_case_line(v_case)) IS NOT NULL THEN
      UPDATE suspicious_account_cases SET notified_risk = 'high', notified_at = now() WHERE id = v_case.id;
      v_sent := v_sent + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('alerts_sent', v_sent);
END;
$function$;
REVOKE ALL ON FUNCTION public.security_scan_accounts() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Daily digest (00:00 UTC = 09:00 KST): silent when nothing is pending
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.security_daily_digest()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_high int; v_med int; v_low int;
  v_lines text;
  v_msg text;
BEGIN
  SELECT count(*) FILTER (WHERE risk = 'high'), count(*) FILTER (WHERE risk = 'medium'), count(*) FILTER (WHERE risk = 'low')
    INTO v_high, v_med, v_low
  FROM suspicious_account_cases WHERE status = 'pending';

  -- 'low' alone never triggers a message
  IF v_high + v_med = 0 THEN
    RETURN jsonb_build_object('sent', false);
  END IF;

  SELECT string_agg(security_case_line(c), E'\n' ORDER BY (c.risk = 'high') DESC, c.id)
    INTO v_lines
  FROM (
    SELECT * FROM suspicious_account_cases
    WHERE status = 'pending' AND risk IN ('high', 'medium')
    ORDER BY (risk = 'high') DESC, id
    LIMIT 15
  ) c;

  v_msg := format(E'📋 의심 계정 대기 — 높음 %s · 중간 %s · 낮음 %s\n%s', v_high, v_med, v_low, v_lines);

  IF security_notify_discord(v_msg) IS NULL THEN
    RETURN jsonb_build_object('sent', false, 'error', 'notify_failed');
  END IF;

  UPDATE suspicious_account_cases
     SET notified_risk = risk, notified_at = coalesce(notified_at, now())
   WHERE status = 'pending' AND risk = 'medium' AND notified_risk IS NULL;

  RETURN jsonb_build_object('sent', true, 'high', v_high, 'medium', v_med, 'low', v_low);
END;
$function$;
REVOKE ALL ON FUNCTION public.security_daily_digest() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 6. Admin RPCs (global admin only) — used by the admin screen
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_suspicious_cases(p_status text DEFAULT 'pending')
RETURNS TABLE (
  id bigint, risk text, status text, shared_ip_count integer, shared_rooms jsonb,
  user_a uuid, email_a text, nickname_a text, banned_a boolean,
  user_b uuid, email_b text, nickname_b text, banned_b boolean,
  first_detected_at timestamptz, last_detected_at timestamptz,
  note text, resolved_at timestamptz,
  device_a text, device_b text, same_device boolean,
  shared_ips text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_global_admin() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT c.id, c.risk, c.status, c.shared_ip_count, c.shared_rooms,
         c.user_a, pa.email, pa.nickname,
         EXISTS (SELECT 1 FROM banned_users b WHERE b.user_id = c.user_a AND b.lifted_at IS NULL),
         c.user_b, pb.email, pb.nickname,
         EXISTS (SELECT 1 FROM banned_users b WHERE b.user_id = c.user_b AND b.lifted_at IS NULL),
         c.first_detected_at, c.last_detected_at, c.note, c.resolved_at,
         ua_label(d.ua_a), ua_label(d.ua_b), coalesce(d.ua_a = d.ua_b, false),
         ARRAY(SELECT CASE WHEN family(x.ip_key) = 6 THEN text(x.ip_key) ELSE host(x.ip_key) END
               FROM account_ip_log x
               JOIN account_ip_log y ON y.ip_key = x.ip_key AND y.user_id = c.user_b
               WHERE x.user_id = c.user_a
               ORDER BY greatest(x.last_seen, y.last_seen) DESC)
  FROM suspicious_account_cases c
  LEFT JOIN profiles pa ON pa.id = c.user_a
  LEFT JOIN profiles pb ON pb.id = c.user_b
  LEFT JOIN LATERAL security_case_devices(c.user_a, c.user_b) d ON true
  WHERE p_status IS NULL OR c.status = p_status
  ORDER BY CASE c.risk WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, c.last_detected_at DESC;
END;
$function$;

-- p_status: 'cleared' (no problem; never alerted again), 'actioned', or 'pending' (reopen)
CREATE OR REPLACE FUNCTION public.admin_resolve_suspicious_case(p_id bigint, p_status text, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_global_admin() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('pending', 'cleared', 'actioned') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  UPDATE suspicious_account_cases
     SET status = p_status,
         note = coalesce(nullif(btrim(p_note), ''), note),
         resolved_by = CASE WHEN p_status = 'pending' THEN NULL ELSE auth.uid() END,
         resolved_at = CASE WHEN p_status = 'pending' THEN NULL ELSE now() END
   WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'case_not_found';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_suspicious_cases(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_resolve_suspicious_case(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_suspicious_cases(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resolve_suspicious_case(bigint, text, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- 7. Schedules
-- ---------------------------------------------------------------------------------------------
SELECT cron.schedule('security-scan',   '*/5 * * * *', $$SELECT public.security_scan_accounts()$$);
SELECT cron.schedule('security-digest', '0 0 * * *',   $$SELECT public.security_daily_digest()$$);

-- ---------------------------------------------------------------------------------------------
-- Rollback
-- ---------------------------------------------------------------------------------------------
-- SELECT cron.unschedule('security-scan');
-- SELECT cron.unschedule('security-digest');
-- DROP FUNCTION IF EXISTS public.admin_resolve_suspicious_case(bigint, text, text);
-- DROP FUNCTION IF EXISTS public.admin_list_suspicious_cases(text);
-- DROP FUNCTION IF EXISTS public.security_daily_digest();
-- DROP FUNCTION IF EXISTS public.security_scan_accounts();
-- DROP FUNCTION IF EXISTS public.security_case_line(public.suspicious_account_cases);
-- DROP FUNCTION IF EXISTS public.security_notify_discord(text);
-- DROP FUNCTION IF EXISTS public.security_case_devices(uuid, uuid);
-- DROP FUNCTION IF EXISTS public.ua_label(text);
-- DROP TABLE IF EXISTS public.suspicious_account_cases;
-- DROP TABLE IF EXISTS public.account_ip_log;
