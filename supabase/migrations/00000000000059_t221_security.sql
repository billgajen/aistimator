-- T-221 (part one of two): security fixes from the 30 Nov review.
-- ADDITIVE, plus tightenings that the code live BEFORE this ticket never trips over. It goes first,
-- before the worker and the web app. Part two (migration 60) closes what only the NEW web app can
-- live with, and goes after it.
--
-- 1. assistant_calls.state_json: what has happened on a call (her notes of it, the caller's details
--    as corrected, the per-call counts, the referee's counts). Kept HERE, on the server's own row,
--    instead of in the signed session the caller's page holds: a page that sends an old session
--    again can no longer undo anything. Not readable by a signed-in business (migration 53 grants
--    assistant_calls column by column, and this one is not added to it).
-- 2. assistant_call_start: one call's start, atomically for one business: how many calls it has
--    live now, the minutes used INCLUDING the calls that are live, and how many calls one estimate
--    page has started today. Parallel starts wait for each other, so none slips through.
-- 3. assistant_call_claim / _release / _keep: the per-call counts and state, changed atomically.
-- 4. abuse_counters: a small counter store in the database, used when Upstash is off or does not
--    answer, for strikes, blocks, the day's call limits and the limits on what costs money.
-- 5. stale_unlinked_uploads: the uploads never linked to a request, for the daily clean-up.
-- 6. get_current_tenant_id gets a search_path; tenant_slug_taken is the server's alone.
-- 7. tenants.slug_changed_at is the server's alone (the slug already was).
-- 8. Every UPDATE rule says its WITH CHECK in so many words. (Postgres already applied USING to
--    the new row when a rule had none, so this changes what is written down, not what is allowed.)
--
-- Nothing is renamed, dropped or re-typed, and no value of any existing row changes.

-- ---------------------------------------------------------------------------------------------
-- 1. the call's own state
-- ---------------------------------------------------------------------------------------------
ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS state_json JSONB NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN assistant_calls.state_json IS 'T-221: what has happened on the call (notes, corrected details, per-call counts, the referee''s counts). Server only: not granted to authenticated.';

-- the per-quote count of a day's calls reads by quote
CREATE INDEX IF NOT EXISTS assistant_calls_quote_idx ON assistant_calls (quote_id, started_at) WHERE quote_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------
-- 2. one call's start
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION assistant_call_start(
  p_tenant_id TEXT,
  p_kind TEXT,
  p_placed_on TEXT,
  p_quote_id TEXT,
  p_engine TEXT,
  p_voice TEXT,
  p_contact JSONB,
  p_cost JSONB,
  p_state JSONB,
  p_since TIMESTAMPTZ,       -- minutes are counted from here; NULL = for the life of the account
  p_limit_seconds INTEGER,   -- the minutes allowed, in seconds; NULL = not checked
  p_call_seconds INTEGER,    -- the longest one call can be: a live call is counted up to this
  p_stale_seconds INTEGER,   -- a live call that has sent nothing for this long is over
  p_max_live INTEGER,        -- calls at once for one business
  p_per_quote_day INTEGER    -- calls a day from one estimate page; NULL = not checked
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_fresh TIMESTAMPTZ := clock_timestamp() - make_interval(secs => greatest(p_stale_seconds, 1));
  v_live INTEGER;
  v_used BIGINT;
  v_today INTEGER;
  v_id TEXT;
BEGIN
  -- one business's starts happen one at a time
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant-call:' || p_tenant_id, 0));

  SELECT count(*) INTO v_live
    FROM assistant_calls
   WHERE tenant_id = p_tenant_id AND status = 'live' AND kind IN ('customer', 'owner_test') AND last_seen_at > v_fresh;
  IF v_live >= p_max_live THEN
    RETURN jsonb_build_object('ok', false, 'why', 'busy');
  END IF;

  IF p_limit_seconds IS NOT NULL THEN
    -- an ended call counts what it was billed; a live one counts its seconds so far (a silent one, to its last sign of life)
    SELECT coalesce(sum(
             CASE WHEN status = 'ended' THEN billed_seconds
                  ELSE least(p_call_seconds, greatest(0, ceil(extract(epoch FROM (CASE WHEN last_seen_at > v_fresh THEN v_now ELSE last_seen_at END) - started_at))::INTEGER))
             END), 0)
      INTO v_used
      FROM assistant_calls
     WHERE tenant_id = p_tenant_id AND kind = p_kind AND (p_since IS NULL OR started_at >= p_since);
    IF v_used >= p_limit_seconds THEN
      RETURN jsonb_build_object('ok', false, 'why', 'no_minutes');
    END IF;
  END IF;

  IF p_quote_id IS NOT NULL AND p_per_quote_day IS NOT NULL THEN
    SELECT count(*) INTO v_today
      FROM assistant_calls
     WHERE tenant_id = p_tenant_id AND quote_id = p_quote_id AND kind = 'customer' AND started_at > v_now - interval '24 hours';
    IF v_today >= p_per_quote_day THEN
      RETURN jsonb_build_object('ok', false, 'why', 'quote_limit');
    END IF;
  END IF;

  INSERT INTO assistant_calls (tenant_id, kind, placed_on, quote_id, engine, voice, contact_json, cost_json, state_json)
  VALUES (p_tenant_id, p_kind, p_placed_on, p_quote_id, p_engine, p_voice, p_contact, p_cost, coalesce(p_state, '{}'::jsonb))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. the call's counts and state, changed atomically, and only while the call is live
-- ---------------------------------------------------------------------------------------------
-- Count one more of something on a call, unless it has had its share. True = it may go ahead.
CREATE OR REPLACE FUNCTION assistant_call_claim(p_call_id TEXT, p_tenant_id TEXT, p_counter TEXT, p_limit INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE assistant_calls
     SET state_json = jsonb_set(
           jsonb_set(state_json, '{counts}', coalesce(state_json -> 'counts', '{}'::jsonb), true),
           ARRAY['counts', p_counter],
           to_jsonb(coalesce((state_json -> 'counts' ->> p_counter)::INTEGER, 0) + 1),
           true),
         last_seen_at = now()
   WHERE id = p_call_id AND tenant_id = p_tenant_id AND status = 'live'
     AND coalesce((state_json -> 'counts' ->> p_counter)::INTEGER, 0) < p_limit;
  RETURN FOUND;
END;
$$;

-- Give one back: the thing that was counted did not happen after all.
CREATE OR REPLACE FUNCTION assistant_call_release(p_call_id TEXT, p_tenant_id TEXT, p_counter TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE assistant_calls
     SET state_json = jsonb_set(state_json, ARRAY['counts', p_counter], to_jsonb(greatest(0, coalesce((state_json -> 'counts' ->> p_counter)::INTEGER, 0) - 1)), true)
   WHERE id = p_call_id AND tenant_id = p_tenant_id AND state_json -> 'counts' ? p_counter;
END;
$$;

-- Keep one part of the call's state (her notes, the caller's details, the referee's counts). Each
-- part is set on its own, so two requests of one call that overlap do not undo each other.
CREATE OR REPLACE FUNCTION assistant_call_keep(p_call_id TEXT, p_tenant_id TEXT, p_key TEXT, p_value JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_key NOT IN ('notes', 'contact', 'referee') THEN
    RAISE EXCEPTION 'Not a part of a call''s state' USING ERRCODE = '22023';
  END IF;
  UPDATE assistant_calls
     SET state_json = jsonb_set(state_json, ARRAY[p_key], coalesce(p_value, 'null'::jsonb), true)
   WHERE id = p_call_id AND tenant_id = p_tenant_id AND status = 'live';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION assistant_call_start(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, JSONB, TIMESTAMPTZ, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION assistant_call_claim(TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION assistant_call_release(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION assistant_call_keep(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assistant_call_start(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, JSONB, TIMESTAMPTZ, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION assistant_call_claim(TEXT, TEXT, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION assistant_call_release(TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION assistant_call_keep(TEXT, TEXT, TEXT, JSONB) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 4. counters in the database, for when Upstash is off or does not answer
-- ---------------------------------------------------------------------------------------------
-- A key is a hash made by the server: no address, device or business is written here in the clear.
CREATE TABLE IF NOT EXISTS abuse_counters (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  value TEXT,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS abuse_counters_expires_idx ON abuse_counters (expires_at);
COMMENT ON TABLE abuse_counters IS 'T-221: counters and small records with an expiry (strikes, blocks, limits), for when Upstash is off or unreachable. Server only.';

ALTER TABLE abuse_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON abuse_counters FROM PUBLIC, anon, authenticated;
GRANT ALL ON abuse_counters TO service_role;

-- Add one to each key and make sure it expires. A key that has run out starts again at one.
CREATE OR REPLACE FUNCTION abuse_counter_add(p_keys TEXT[], p_ttls INTEGER[])
RETURNS INTEGER[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out INTEGER[] := '{}';
  v_count INTEGER;
  i INTEGER;
BEGIN
  IF coalesce(array_length(p_keys, 1), 0) <> coalesce(array_length(p_ttls, 1), 0) OR coalesce(array_length(p_keys, 1), 0) > 20 THEN
    RAISE EXCEPTION 'Keys and their lives must match, twenty at most' USING ERRCODE = '22023';
  END IF;
  FOR i IN 1 .. coalesce(array_length(p_keys, 1), 0) LOOP
    INSERT INTO abuse_counters AS c (key, count, value, expires_at)
    VALUES (p_keys[i], 1, NULL, now() + make_interval(secs => greatest(p_ttls[i], 1)))
    ON CONFLICT (key) DO UPDATE
      SET count = CASE WHEN c.expires_at <= now() THEN 1 ELSE c.count + 1 END,
          value = CASE WHEN c.expires_at <= now() THEN NULL ELSE c.value END,
          expires_at = now() + make_interval(secs => greatest(p_ttls[i], 1))
    RETURNING c.count INTO v_count;
    v_out := v_out || v_count;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION abuse_counter_add(TEXT[], INTEGER[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION abuse_counter_add(TEXT[], INTEGER[]) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 5. uploads never linked to a request (the daily clean-up asks this)
-- ---------------------------------------------------------------------------------------------
-- Only a file made by one of the two "start an upload" routes (their keys are the business's id,
-- an optional "dashboard", then a number and a dash), only a photo or a document, and never one
-- that anything still points at: a request or a held request, a problem report's screenshot, a
-- business's logo, an estimate's PDF.
CREATE OR REPLACE FUNCTION stale_unlinked_uploads(p_before TIMESTAMPTZ, p_limit INTEGER)
RETURNS TABLE (id TEXT, tenant_id TEXT, r2_key TEXT, kind TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id, a.tenant_id, a.r2_key, a.type::TEXT
    FROM assets a
   WHERE a.quote_request_id IS NULL
     AND a.created_at < p_before
     AND a.type::TEXT IN ('image', 'document')
     AND left(a.r2_key, length(a.tenant_id) + 1) = a.tenant_id || '/'
     AND substr(a.r2_key, length(a.tenant_id) + 2) ~ '^(dashboard/)?[0-9]+-'
     AND NOT EXISTS (SELECT 1 FROM quote_requests qr WHERE qr.tenant_id = a.tenant_id AND qr.asset_ids ? a.id)
     AND NOT EXISTS (SELECT 1 FROM request_leads rl WHERE rl.tenant_id = a.tenant_id AND rl.asset_ids ? a.id)
     AND NOT EXISTS (SELECT 1 FROM support_reports sr WHERE sr.screenshot_asset_id = a.id)
     AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.branding_json ->> 'logoAssetId' = a.id)
     AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.pdf_asset_id = a.id)
   ORDER BY a.created_at
   LIMIT greatest(1, least(p_limit, 500))
$$;
REVOKE ALL ON FUNCTION stale_unlinked_uploads(TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION stale_unlinked_uploads(TIMESTAMPTZ, INTEGER) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 6. two functions
-- ---------------------------------------------------------------------------------------------
ALTER FUNCTION get_current_tenant_id() SET search_path = public;
-- nothing a browser or the app runs asks this: the database's own rules and the server do
REVOKE ALL ON FUNCTION tenant_slug_taken(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tenant_slug_taken(TEXT, TEXT) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 7. "the one change of a quote link has been used" is the server's to say
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tenants_slug_guard() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.slug IS DISTINCT FROM OLD.slug OR NEW.slug_changed_at IS DISTINCT FROM OLD.slug_changed_at)
     AND coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'The quote link can only be changed from the Share page' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- The trigger was made for a change of `slug` alone ("BEFORE UPDATE OF slug"), so a change of
-- slug_changed_at by itself never reached the function: it is made again for both columns.
DROP TRIGGER IF EXISTS tenants_slug_guard ON tenants;
CREATE TRIGGER tenants_slug_guard
  BEFORE UPDATE OF slug, slug_changed_at ON tenants
  FOR EACH ROW EXECUTE FUNCTION tenants_slug_guard();

-- ---------------------------------------------------------------------------------------------
-- 8. every UPDATE rule says its WITH CHECK
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE
  p RECORD;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, qual
      FROM pg_policies
     WHERE schemaname = 'public' AND cmd IN ('UPDATE', 'ALL') AND with_check IS NULL AND qual IS NOT NULL
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I WITH CHECK (%s)', p.policyname, p.schemaname, p.tablename, p.qual);
  END LOOP;
END;
$$;
