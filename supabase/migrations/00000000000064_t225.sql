-- T-225: reliability and SaaS basics, the T-224 follow-ups.
-- One file for the whole ticket. Additive only. It says how to go back.
-- (Only Part E1 needed the database: the "charged on" setting of Part B lives inside the price
-- line's own JSON, and Parts A, C, D and F changed no table.)

-- ===== PART E1 (data export and closing an account): begin =====
-- E1: a business can download a copy of its data and close its account, as the Privacy Policy says.
--
-- ADDITIVE ONLY. Two new tables, five new columns on tenants (all empty for every existing row), one
-- guard trigger on those five columns, and four functions. Nothing is renamed, dropped or re-typed,
-- and no existing function or policy is changed. The web app and worker of T-224 read and write none
-- of it. The web app of T-225 NEEDS it (its Settings page reads tenants.closing_at).
--
-- 1. data_exports: one row for each copy of its data a business asks for. The server writes it; the
--    worker makes the zip and stores it privately; the business reads its own rows (never the
--    storage key). One copy at a time for a business: the database refuses a second open row.
-- 2. tenants.closing_at / delete_after / closed_by / closing_state / purge_started_at: an account
--    that is being closed. Only the server sets them (the trigger), and only through the functions
--    below.
-- 3. account_deletions: the record that an account was deleted: its id and the dates. No name, no
--    address. While a deletion is under way it also holds what is still to do (the sign-ins to
--    delete, and where the last email goes); both are emptied when done.
-- 4. account_closure_begin / account_closure_undo: close an account and keep it again, each in one
--    transaction. Closing switches off what takes new work (the website form and quote link through
--    tenant_sites.is_active, which every public route already reads; the assistant; WhatsApp; SMS)
--    and remembers what it switched off, so keeping the account puts back exactly that.
-- 5. account_purge_claim / account_purge_step: delete a closed account's rows for good. BOTH check
--    in the database that the account is closed and past its date: they cannot be run for any other
--    account, whatever the caller says. A platform admin's own business and the example business
--    can be neither closed nor deleted.
--
-- TO GO BACK (nothing else reads these):
--   DROP FUNCTION IF EXISTS public.account_purge_step(TEXT, INTEGER);
--   DROP FUNCTION IF EXISTS public.account_purge_claim(TEXT, TEXT);
--   DROP FUNCTION IF EXISTS public.account_closure_undo(TEXT);
--   DROP FUNCTION IF EXISTS public.account_closure_begin(TEXT, TEXT, INTEGER, JSONB);
--   DROP TRIGGER IF EXISTS tenants_closing_guard ON tenants;
--   DROP FUNCTION IF EXISTS public.tenants_closing_guard();
--   DROP TABLE IF EXISTS data_exports;
--   (keep account_deletions if any account was deleted: it is the proof; otherwise DROP TABLE IF EXISTS account_deletions;)
--   (first keep every account that is closing: SELECT account_closure_undo(id) FROM tenants WHERE closing_at IS NOT NULL;)
--   ALTER TABLE tenants DROP COLUMN IF EXISTS closing_at, DROP COLUMN IF EXISTS delete_after, DROP COLUMN IF EXISTS closed_by,
--     DROP COLUMN IF EXISTS closing_state, DROP COLUMN IF EXISTS purge_started_at;

-- ---------------------------------------------------------------------------------------------
-- 1. copies of a business's data
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS data_exports (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('exp'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- the signed-in account that asked: the business's own, or the platform admin's
  requested_by UUID,
  requested_via TEXT NOT NULL DEFAULT 'owner' CHECK (requested_via IN ('owner', 'admin')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'working', 'ready', 'failed', 'expired')),
  -- where the zip is, in private storage, under the business's own folder. Never given to a browser.
  r2_key TEXT,
  size_bytes BIGINT,
  -- how many rows of each kind went in (counts only)
  counts_json JSONB,
  -- a code of our own. Never an error's text.
  error_code TEXT,
  -- the zip is deleted from storage after this
  expires_at TIMESTAMPTZ,
  emailed_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE data_exports IS 'T-225: one row a copy of a business''s data (a zip of CSV and JSON files in private storage). Written by the server only; a business reads its own rows, without the storage key. The zip is deleted when it expires.';

-- one copy at a time for a business
CREATE UNIQUE INDEX IF NOT EXISTS data_exports_one_open_idx ON data_exports (tenant_id) WHERE status IN ('queued', 'working');
CREATE INDEX IF NOT EXISTS data_exports_tenant_idx ON data_exports (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS data_exports_expiry_idx ON data_exports (expires_at) WHERE status = 'ready';

DROP TRIGGER IF EXISTS data_exports_updated_at ON data_exports;
CREATE TRIGGER data_exports_updated_at
  BEFORE UPDATE ON data_exports
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE data_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON data_exports FROM anon;
REVOKE ALL ON data_exports FROM authenticated;
-- a business reads its own rows; only the server writes one. The storage key and who asked are not
-- among the columns a signed-in account may select.
GRANT SELECT (id, tenant_id, requested_via, status, size_bytes, counts_json, error_code, expires_at, emailed_at, started_at, finished_at, created_at, updated_at) ON data_exports TO authenticated;
GRANT ALL ON data_exports TO service_role;

DROP POLICY IF EXISTS "Businesses can view own data exports" ON data_exports;
CREATE POLICY "Businesses can view own data exports" ON data_exports
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------------------------------------------------------------------------------------------
-- 2. an account that is being closed
-- ---------------------------------------------------------------------------------------------
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS closing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delete_after TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closed_by TEXT,
  ADD COLUMN IF NOT EXISTS closing_state JSONB,
  ADD COLUMN IF NOT EXISTS purge_started_at TIMESTAMPTZ;

COMMENT ON COLUMN tenants.closing_at IS 'T-225: when the account was closed; null for an open account. While set: the form, the quote link, the assistant, WhatsApp and SMS take no new work (account_closure_begin switched them off)';
COMMENT ON COLUMN tenants.delete_after IS 'T-225: the account and its data are deleted for good once this has passed. Until the deletion starts the account can be kept (account_closure_undo)';
COMMENT ON COLUMN tenants.closed_by IS 'T-225: owner (the business closed it) or admin (a platform admin did)';
COMMENT ON COLUMN tenants.closing_state IS 'T-225: what closing switched off, so that keeping the account puts back exactly that: {sites: [ids], assistant, whatsapp, sms, plan}';
COMMENT ON COLUMN tenants.purge_started_at IS 'T-225: set when the deletion has started (account_purge_claim). From then the account can no longer be kept';

CREATE INDEX IF NOT EXISTS tenants_delete_after_idx ON tenants (delete_after) WHERE closing_at IS NOT NULL;

-- A business cannot set these itself with its own sign-in: closing asks for the business's name,
-- cancels the plan and sends an email, and all of that is the server's.
CREATE OR REPLACE FUNCTION public.tenants_closing_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    IF TG_OP = 'INSERT' AND (
      NEW.closing_at IS NOT NULL OR NEW.delete_after IS NOT NULL OR NEW.closed_by IS NOT NULL
      OR NEW.closing_state IS NOT NULL OR NEW.purge_started_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (
      NEW.closing_at IS DISTINCT FROM OLD.closing_at
      OR NEW.delete_after IS DISTINCT FROM OLD.delete_after
      OR NEW.closed_by IS DISTINCT FROM OLD.closed_by
      OR NEW.closing_state IS DISTINCT FROM OLD.closing_state
      OR NEW.purge_started_at IS DISTINCT FROM OLD.purge_started_at
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tenants_closing_guard ON tenants;
CREATE TRIGGER tenants_closing_guard
  BEFORE INSERT OR UPDATE OF closing_at, delete_after, closed_by, closing_state, purge_started_at ON tenants
  FOR EACH ROW
  EXECUTE FUNCTION tenants_closing_guard();

COMMENT ON FUNCTION public.tenants_closing_guard IS 'T-225: a business cannot close, keep or date its own account through the database API; only the service role can';

-- ---------------------------------------------------------------------------------------------
-- 3. the record of a deleted account
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS account_deletions (
  -- no foreign key: this row outlives the business it names
  tenant_id TEXT PRIMARY KEY,
  closed_by TEXT,
  closing_at TIMESTAMPTZ NOT NULL,
  delete_after TIMESTAMPTZ NOT NULL,
  purge_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- stored files removed so far (a count), and when none were left
  files_deleted INTEGER NOT NULL DEFAULT 0,
  files_done_at TIMESTAMPTZ,
  rows_deleted_at TIMESTAMPTZ,
  -- still to do while the deletion is under way; both are emptied when done
  user_ids UUID[] NOT NULL DEFAULT '{}',
  notify_email TEXT,
  finished_at TIMESTAMPTZ
);

COMMENT ON TABLE account_deletions IS 'T-225: proof that an account was deleted: its id and the dates, nothing about the business or a person. user_ids (the sign-ins still to delete) and notify_email (where the last email goes) are held only while the deletion is under way and are emptied when it is finished. Service role only.';

CREATE INDEX IF NOT EXISTS account_deletions_open_idx ON account_deletions (purge_started_at) WHERE finished_at IS NULL;

ALTER TABLE account_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON account_deletions FROM anon;
REVOKE ALL ON account_deletions FROM authenticated;
GRANT ALL ON account_deletions TO service_role;
-- (no policy: no signed-in account reads or writes it)

-- ---------------------------------------------------------------------------------------------
-- 4. close an account, and keep it again
-- ---------------------------------------------------------------------------------------------
-- Close. Everything in one transaction: the marks, and the switches that stop new work. p_state is
-- what the caller already did outside the database (what it asked of Stripe), kept with the rest.
-- reason: ok | already (dates of the closing under way are returned) | not_found | demo | platform_admin
CREATE OR REPLACE FUNCTION public.account_closure_begin(
  p_tenant_id TEXT,
  p_closed_by TEXT,
  p_days INTEGER,
  p_state JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (started BOOLEAN, reason TEXT, closing_since TIMESTAMPTZ, deletes_after TIMESTAMPTZ)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_demo BOOLEAN;
  v_closing TIMESTAMPTZ;
  v_delete TIMESTAMPTZ;
  v_now TIMESTAMPTZ := now();
  v_sites TEXT[];
  v_assistant BOOLEAN;
  v_whatsapp BOOLEAN;
  v_sms BOOLEAN;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_closed_by IS NULL OR p_closed_by NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'p_closed_by must be owner or admin' USING ERRCODE = '22023';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 90 THEN
    RAISE EXCEPTION 'p_days must be between 1 and 90' USING ERRCODE = '22023';
  END IF;

  -- one closing at a time for a business
  SELECT t.is_demo, t.closing_at, t.delete_after INTO v_demo, v_closing, v_delete
  FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'not_found'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;
  IF coalesce(v_demo, false) THEN
    RETURN QUERY SELECT false, 'demo'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM user_profiles p WHERE p.tenant_id = p_tenant_id AND p.role = 'admin') THEN
    RETURN QUERY SELECT false, 'platform_admin'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;
  IF v_closing IS NOT NULL THEN
    RETURN QUERY SELECT false, 'already'::TEXT, v_closing, v_delete;
    RETURN;
  END IF;

  -- what takes new work is switched off, and what was on is remembered
  WITH off AS (
    UPDATE tenant_sites s SET is_active = false WHERE s.tenant_id = p_tenant_id AND s.is_active RETURNING s.id
  )
  SELECT coalesce(array_agg(off.id::TEXT), '{}') INTO v_sites FROM off;

  WITH off AS (
    UPDATE assistant_settings a SET enabled = false WHERE a.tenant_id = p_tenant_id AND a.enabled RETURNING 1
  )
  SELECT count(*) > 0 INTO v_assistant FROM off;

  WITH off AS (
    UPDATE whatsapp_configs w SET is_active = false WHERE w.tenant_id = p_tenant_id AND w.is_active RETURNING 1
  )
  SELECT count(*) > 0 INTO v_whatsapp FROM off;

  WITH off AS (
    UPDATE sms_configs c SET is_active = false WHERE c.tenant_id = p_tenant_id AND c.is_active RETURNING 1
  )
  SELECT count(*) > 0 INTO v_sms FROM off;

  UPDATE tenants
  SET closing_at = v_now,
      delete_after = v_now + make_interval(days => p_days),
      closed_by = p_closed_by,
      closing_state = coalesce(p_state, '{}'::jsonb)
        || jsonb_build_object('sites', to_jsonb(v_sites), 'assistant', v_assistant, 'whatsapp', v_whatsapp, 'sms', v_sms),
      purge_started_at = NULL
  WHERE id = p_tenant_id;

  RETURN QUERY SELECT true, 'ok'::TEXT, v_now, v_now + make_interval(days => p_days);
END;
$$;

COMMENT ON FUNCTION public.account_closure_begin IS
  'T-225: close an account: mark it, date its deletion, and switch off what takes new work, in one step (service role only). Refused for the example business and for a platform admin''s own';

-- Keep. Puts back exactly what closing switched off and clears the marks. Refused once the deletion
-- has started. reason: ok | not_found | not_closing | too_late. state: what closing had remembered.
CREATE OR REPLACE FUNCTION public.account_closure_undo(p_tenant_id TEXT)
RETURNS TABLE (kept BOOLEAN, reason TEXT, state JSONB)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_closing TIMESTAMPTZ;
  v_state JSONB;
  v_purge TIMESTAMPTZ;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;

  SELECT t.closing_at, coalesce(t.closing_state, '{}'::jsonb), t.purge_started_at INTO v_closing, v_state, v_purge
  FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'not_found'::TEXT, NULL::JSONB;
    RETURN;
  END IF;
  IF v_closing IS NULL THEN
    RETURN QUERY SELECT false, 'not_closing'::TEXT, NULL::JSONB;
    RETURN;
  END IF;
  IF v_purge IS NOT NULL OR EXISTS (SELECT 1 FROM account_deletions d WHERE d.tenant_id = p_tenant_id) THEN
    RETURN QUERY SELECT false, 'too_late'::TEXT, NULL::JSONB;
    RETURN;
  END IF;

  IF jsonb_typeof(v_state -> 'sites') = 'array' THEN
    UPDATE tenant_sites s SET is_active = true
    WHERE s.tenant_id = p_tenant_id AND s.id::TEXT IN (SELECT jsonb_array_elements_text(v_state -> 'sites'));
  END IF;
  IF v_state ->> 'assistant' = 'true' THEN
    UPDATE assistant_settings a SET enabled = true WHERE a.tenant_id = p_tenant_id;
  END IF;
  IF v_state ->> 'whatsapp' = 'true' THEN
    UPDATE whatsapp_configs w SET is_active = true WHERE w.tenant_id = p_tenant_id;
  END IF;
  IF v_state ->> 'sms' = 'true' THEN
    UPDATE sms_configs c SET is_active = true WHERE c.tenant_id = p_tenant_id;
  END IF;

  UPDATE tenants
  SET closing_at = NULL, delete_after = NULL, closed_by = NULL, closing_state = NULL, purge_started_at = NULL
  WHERE id = p_tenant_id;

  RETURN QUERY SELECT true, 'ok'::TEXT, v_state;
END;
$$;

COMMENT ON FUNCTION public.account_closure_undo IS
  'T-225: keep a closed account: put back what closing switched off and clear the marks, in one step (service role only). Refused once the deletion has started';

-- ---------------------------------------------------------------------------------------------
-- 5. delete a closed account for good
-- ---------------------------------------------------------------------------------------------
-- Claim. The point of no return, and the first place the date is checked: an account that is not
-- closed, or whose date has not passed, is refused here whatever the caller says. It writes the
-- record of the deletion (with the sign-ins to delete, and where the last email goes) and stamps
-- the business, after which the account can no longer be kept.
-- reason: ok | not_found | not_closing | not_due | demo | platform_admin
CREATE OR REPLACE FUNCTION public.account_purge_claim(p_tenant_id TEXT, p_notify_email TEXT DEFAULT NULL)
RETURNS TABLE (claimed BOOLEAN, reason TEXT)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_demo BOOLEAN;
  v_closing TIMESTAMPTZ;
  v_delete TIMESTAMPTZ;
  v_by TEXT;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;

  SELECT t.is_demo, t.closing_at, t.delete_after, t.closed_by INTO v_demo, v_closing, v_delete, v_by
  FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'not_found'::TEXT;
    RETURN;
  END IF;
  IF v_closing IS NULL OR v_delete IS NULL THEN
    RETURN QUERY SELECT false, 'not_closing'::TEXT;
    RETURN;
  END IF;
  IF v_delete > now() THEN
    RETURN QUERY SELECT false, 'not_due'::TEXT;
    RETURN;
  END IF;
  IF coalesce(v_demo, false) THEN
    RETURN QUERY SELECT false, 'demo'::TEXT;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM user_profiles p WHERE p.tenant_id = p_tenant_id AND p.role = 'admin') THEN
    RETURN QUERY SELECT false, 'platform_admin'::TEXT;
    RETURN;
  END IF;

  INSERT INTO account_deletions (tenant_id, closed_by, closing_at, delete_after, user_ids, notify_email)
  VALUES (
    p_tenant_id, v_by, v_closing, v_delete,
    (SELECT coalesce(array_agg(p.id), '{}') FROM user_profiles p WHERE p.tenant_id = p_tenant_id),
    nullif(trim(coalesce(p_notify_email, '')), '')
  )
  ON CONFLICT (tenant_id) DO NOTHING;

  UPDATE tenants SET purge_started_at = coalesce(purge_started_at, now()) WHERE id = p_tenant_id;

  RETURN QUERY SELECT true, 'ok'::TEXT;
END;
$$;

COMMENT ON FUNCTION public.account_purge_claim IS
  'T-225: start the deletion of a closed account whose date has passed (service role only). Refused, in the database, for any account that is not closed and past its date';

-- One step of the deletion: at most p_batch rows of the large tables, in the order their links
-- need. Answers 'more' while rows are left and 'done' when the business itself is gone. A step is
-- one transaction; the caller repeats it until 'done' (tonight or, if it runs out of time, tomorrow).
-- The date is checked AGAIN here, in the database: a business that was not claimed, is not closed
-- or is not past its date raises an error and nothing is deleted.
--
-- Order: quotes (they point at their request and their service with ON DELETE RESTRICT; their
-- bookings, amendments, approval links, messages and logs go with them), then requests, then the
-- tables that carry the business's id without a link to it (WhatsApp, SMS, measurement examples),
-- then the calls and the file rows, then the business itself: everything else is linked to it with
-- ON DELETE CASCADE (services, prices, form settings, leads, the calendar, the assistant, support
-- messages, usage, the plan's row, profiles, copies of its data).
-- What stays: own_address_changes (its link is ON DELETE SET NULL by design, so an address stays
-- held), admin_activity_logs (what an admin did), stripe_events (no business in them).
CREATE OR REPLACE FUNCTION public.account_purge_step(p_tenant_id TEXT, p_batch INTEGER DEFAULT 500)
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_batch INTEGER := least(greatest(coalesce(p_batch, 500), 1), 5000);
  v_due BOOLEAN;
  v_n INTEGER;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM account_deletions d WHERE d.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'This account has not been claimed for deletion' USING ERRCODE = '42501';
  END IF;

  SELECT (
    t.closing_at IS NOT NULL AND t.delete_after IS NOT NULL AND t.delete_after <= now()
    AND t.purge_started_at IS NOT NULL AND NOT coalesce(t.is_demo, false)
  ) INTO v_due
  FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    -- the business is already gone (an earlier step got that far): only the record is finished
    UPDATE account_deletions SET rows_deleted_at = coalesce(rows_deleted_at, now()) WHERE tenant_id = p_tenant_id;
    RETURN 'done';
  END IF;
  IF NOT coalesce(v_due, false) THEN
    RAISE EXCEPTION 'This account is not closed and past its deletion date' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM user_profiles p WHERE p.tenant_id = p_tenant_id AND p.role = 'admin') THEN
    RAISE EXCEPTION 'A platform admin''s own business is never deleted' USING ERRCODE = '42501';
  END IF;

  WITH gone AS (
    DELETE FROM quotes q WHERE q.id IN (SELECT q2.id FROM quotes q2 WHERE q2.tenant_id = p_tenant_id LIMIT v_batch) RETURNING 1
  )
  SELECT count(*) INTO v_n FROM gone;
  IF v_n >= v_batch THEN RETURN 'more'; END IF;

  WITH gone AS (
    DELETE FROM quote_requests r WHERE r.id IN (SELECT r2.id FROM quote_requests r2 WHERE r2.tenant_id = p_tenant_id LIMIT v_batch) RETURNING 1
  )
  SELECT count(*) INTO v_n FROM gone;
  IF v_n >= v_batch THEN RETURN 'more'; END IF;

  WITH gone AS (
    DELETE FROM whatsapp_messages m WHERE m.id IN (SELECT m2.id FROM whatsapp_messages m2 WHERE m2.tenant_id = p_tenant_id LIMIT v_batch) RETURNING 1
  )
  SELECT count(*) INTO v_n FROM gone;
  IF v_n >= v_batch THEN RETURN 'more'; END IF;

  WITH gone AS (
    DELETE FROM sms_messages m WHERE m.id IN (SELECT m2.id FROM sms_messages m2 WHERE m2.tenant_id = p_tenant_id LIMIT v_batch) RETURNING 1
  )
  SELECT count(*) INTO v_n FROM gone;
  IF v_n >= v_batch THEN RETURN 'more'; END IF;

  -- (a conversation's remaining messages go with it)
  DELETE FROM whatsapp_conversations c WHERE c.tenant_id = p_tenant_id;
  DELETE FROM sms_conversations c WHERE c.tenant_id = p_tenant_id;
  DELETE FROM whatsapp_configs w WHERE w.tenant_id = p_tenant_id;
  DELETE FROM sms_configs c WHERE c.tenant_id = p_tenant_id;
  DELETE FROM sms_opt_outs o WHERE o.tenant_id = p_tenant_id;
  DELETE FROM measurement_examples e WHERE e.tenant_id = p_tenant_id;

  WITH gone AS (
    DELETE FROM assistant_calls c WHERE c.id IN (SELECT c2.id FROM assistant_calls c2 WHERE c2.tenant_id = p_tenant_id LIMIT v_batch) RETURNING 1
  )
  SELECT count(*) INTO v_n FROM gone;
  IF v_n >= v_batch THEN RETURN 'more'; END IF;

  WITH gone AS (
    DELETE FROM assets a WHERE a.id IN (SELECT a2.id FROM assets a2 WHERE a2.tenant_id = p_tenant_id LIMIT v_batch) RETURNING 1
  )
  SELECT count(*) INTO v_n FROM gone;
  IF v_n >= v_batch THEN RETURN 'more'; END IF;

  -- the business itself, and with it everything still linked to it
  DELETE FROM tenants t WHERE t.id = p_tenant_id;
  UPDATE account_deletions SET rows_deleted_at = now() WHERE tenant_id = p_tenant_id;
  RETURN 'done';
END;
$$;

COMMENT ON FUNCTION public.account_purge_step IS
  'T-225: one step of deleting a closed account''s rows (service role only): answers more or done. Raises, and deletes nothing, unless the account was claimed, is closed and is past its date';

REVOKE ALL ON FUNCTION public.account_closure_begin(TEXT, TEXT, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.account_closure_undo(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.account_purge_claim(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.account_purge_step(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_closure_begin(TEXT, TEXT, INTEGER, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.account_closure_undo(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.account_purge_claim(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.account_purge_step(TEXT, INTEGER) TO service_role;
-- ===== PART E1: end =====
