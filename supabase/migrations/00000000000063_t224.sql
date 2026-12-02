-- T-224: cost and speed before the model's price rise on 1 January, with no loss of quality.
--
-- ADDITIVE ONLY. New nullable columns, new indexes, new functions and one trigger that only keeps a
-- new column up to date. Nothing is renamed, dropped or re-typed, and no existing row's meaning
-- changes. The web app and the worker of T-223 run unchanged against this (they read and write none
-- of it), so it goes first.
--
-- TO GO BACK: the web app and worker before T-224 ignore all of it. To remove it, see each part.

-- =============================================================================================
-- PART 1 (worker, A8). The photo-reading stage's results, kept on the quote
-- =============================================================================================
-- [T224-WORKER-BEGIN]
-- A job is delivered again when a model was busy on every provider (up to ten times) or a step
-- failed (up to three). Each delivery used to read the customer's photos again from the start,
-- although the first one had already been answered, and charged, for them. The worker now keeps
-- what the photo stage produced here as soon as that stage ends, a later delivery of the same job
-- starts from it, and it is emptied when the quote is stored with its price
-- (apps/worker/src/vision-checkpoint.ts). It holds what signals_json holds for every quote (what
-- was read from the photos), and what the stage cost. Null for every quote that is not in the
-- middle of being priced.
--   To go back: the worker before T-224 neither reads nor writes it. To remove it:
--     DROP TRIGGER IF EXISTS quotes_vision_stage_guard ON quotes;
--     DROP FUNCTION IF EXISTS public.quotes_vision_stage_guard();
--     ALTER TABLE quotes DROP COLUMN IF EXISTS vision_stage_json;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS vision_stage_json JSONB;

COMMENT ON COLUMN quotes.vision_stage_json IS 'T-224: what the photo-reading stage of a quote being priced produced, kept between deliveries of its job so the photos are never read twice. Written and emptied by the worker only; null once the quote is stored with its price.';

-- Only the server writes it. A signed-in account may change some columns of its own quotes
-- (migration 60 lists the ones it may not); this one is the worker's alone: what is in it is used
-- to price the quote.
CREATE OR REPLACE FUNCTION public.quotes_vision_stage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role'
     AND NEW.vision_stage_json IS DISTINCT FROM OLD.vision_stage_json THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS quotes_vision_stage_guard ON quotes;
CREATE TRIGGER quotes_vision_stage_guard
  BEFORE UPDATE OF vision_stage_json ON quotes
  FOR EACH ROW EXECUTE FUNCTION quotes_vision_stage_guard();

COMMENT ON FUNCTION public.quotes_vision_stage_guard IS 'T-224: a signed-in account cannot write what the worker keeps of a quote''s photo stage; only the service role can';
-- [T224-WORKER-END]

-- =============================================================================================
-- PART 2 (Murph, B1). A service's typical prices, worked out when its pricing is saved
-- =============================================================================================
-- [T224-MURPH-BEGIN]
-- Until now every call with Murph worked out each service's typical price as the call started, by
-- asking the pricing worker's /preview up to 40 times a service (apps/web lib/assistant/typical.ts).
-- The answer changes only when what it is worked out from changes, so it is now kept on the
-- service, TOGETHER WITH A FINGERPRINT of everything it was worked out from (the service's row, its
-- pricing rules, its questions, the business's tax, currency, region and units, and the build of the
-- web app). The web app reads it only when the fingerprint is today's; anything else is worked out
-- as before and then kept (apps/web lib/assistant/typical-store.ts).
--   { "v": 1, "fp": "<sha-256 of what it came from>", "at": "<when>",
--     "result": { "ok": true, "currency": "USD", "total": 450, "basis": "…", "lines": [ … ] }
--            or { "ok": false, "why": "needs_photos" | "no_price" | "per_unit" } }
-- NULL: none has been worked out yet. No row is changed here: the daily job fills services that are
-- already there (fillTypicalPrices), and a call fills any it meets first.
-- It is the business's own figure about its own service: the existing rules for a service's row
-- apply to it and no new rule is needed (a business can already set its own prices).
--   To go back: the web app before T-224 neither reads nor writes it. To remove it:
--     ALTER TABLE services DROP COLUMN IF EXISTS typical_price_json;
ALTER TABLE services ADD COLUMN IF NOT EXISTS typical_price_json JSONB;

COMMENT ON COLUMN services.typical_price_json IS 'T-224: the assistant''s typical price for this service as last worked out by the pricing engine, with a fingerprint of everything it was worked out from. Read only when the fingerprint still matches; NULL or out of date: worked out again. Written by the server only.';
-- [T224-MURPH-END]

-- =============================================================================================
-- PART 3 (dashboard and database, C2, D1, D2). quotes.updated_at, indexes, grouped counts
-- =============================================================================================
-- [T224-DATA-BEGIN]

-- ---------------------------------------------------------------------------------------------
-- C2. quotes.updated_at: when a quote last changed (the dashboard's "has anything changed?")
-- ---------------------------------------------------------------------------------------------
-- The dashboard asked five questions of `quotes` every five seconds, one of them an OR over five
-- time columns with no index. It now asks one: "which quotes of this business changed last?",
-- answered from an index on (tenant_id, updated_at).
--
-- The order matters and is kept by the block below being ONE statement:
--   1. the column, empty;
--   2. every existing row gets the time it last really changed: the latest of its own event times
--      (made, sent, opened, accepted, paid, declined, edited, approved, reminded, final invoice
--      recorded). Not "now": an old quote must not look changed today. token_expires_at is left
--      out on purpose: it is a time in the future, not something that happened;
--   3. new rows get NOW() by default.
-- Then, outside the block: the trigger (4) and the index (5). The trigger does not exist yet when
-- the rows are filled in, so it cannot overwrite them. The triggers that do exist do nothing on
-- this fill: quotes_keep_link_tokens and quotes_invalidate_approval_links act only when the link,
-- status, version, price or wording changes; quotes_inherit_demo is on is_demo alone and
-- quotes_vision_stage_guard (part 1) on vision_stage_json alone; quotes_system_guard lets the
-- server through (no signed-in account runs a migration).
--
-- SAFE TO RUN TWICE: the block does nothing once the column is there (so the fill can never run
-- with the trigger in place and stamp every quote "now"); the rest is CREATE OR REPLACE / IF NOT
-- EXISTS.
--
-- The column is nullable like every new column of this ticket, but it is never NULL: the default
-- fills it on a new row and the trigger sets it on every new row and every change.
--   To go back: the web app before T-224 neither reads nor writes it. To remove it:
--     DROP TRIGGER IF EXISTS quotes_touch_updated_at ON quotes;
--     DROP FUNCTION IF EXISTS public.quotes_touch_updated_at();
--     DROP INDEX IF EXISTS idx_quotes_tenant_updated_at;
--     ALTER TABLE quotes DROP COLUMN IF EXISTS updated_at;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.quotes ADD COLUMN updated_at TIMESTAMPTZ;
    UPDATE public.quotes
       SET updated_at = LEAST(
             NOW(),
             GREATEST(created_at, sent_at, viewed_at, accepted_at, paid_at, declined_at, last_amended_at,
                      approved_at, reminder_sent_at, final_invoice_recorded_at)
           );
    ALTER TABLE public.quotes ALTER COLUMN updated_at SET DEFAULT NOW();
  END IF;
END;
$$;

COMMENT ON COLUMN quotes.updated_at IS 'T-224: when the row last changed. Set by the database alone (trigger quotes_touch_updated_at) on every new row and every change, whoever makes it; a value sent by a client is overwritten. Rows from before T-224 carry the latest of their own event times.';

-- 4. Every new row and every change, whoever makes it (the server, the worker, or a signed-in
--    business changing its own quote's notes), stamps the row. Whatever the caller sent for
--    updated_at is overwritten, so no client can set it: the most a signed-in account can do is
--    what any of its allowed changes already does, mark its own quote as changed now.
--    clock_timestamp(), not NOW(): NOW() is when the transaction began, so a change that waited
--    for another one to finish would be stamped EARLIER than the change it waited for.
--    With quotes_system_guard (migration 60): that guard compares a fixed list of system columns
--    and updated_at is not one of them, so the two never disagree. BEFORE triggers run in name
--    order: quotes_system_guard first (a refused change raises and nothing is stamped), then this
--    one. The only trigger named after it is quotes_vision_stage_guard (part 1 of this file), which
--    refuses or lets through and changes nothing, so nothing alters what this one wrote.
CREATE OR REPLACE FUNCTION public.quotes_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS quotes_touch_updated_at ON quotes;
CREATE TRIGGER quotes_touch_updated_at
  BEFORE INSERT OR UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION quotes_touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- D1. Indexes (plain CREATE INDEX: a migration runs in a transaction, and the tables are small)
-- ---------------------------------------------------------------------------------------------
--   To go back: DROP INDEX IF EXISTS <name>; nothing depends on any of them.
-- 5. the dashboard's one question, newest change first
CREATE INDEX IF NOT EXISTS idx_quotes_tenant_updated_at ON quotes (tenant_id, updated_at DESC);

-- "has this customer asked this business before?" (the worker asks on every request; only
-- customer_email alone was indexed)
CREATE INDEX IF NOT EXISTS idx_quote_requests_tenant_customer_email ON quote_requests (tenant_id, customer_email);

-- a business's services that are switched on (every form load, request and call; only tenant_id
-- alone was indexed). `active` is a boolean.
CREATE INDEX IF NOT EXISTS idx_services_tenant_active ON services (tenant_id) WHERE active;

-- quote_feedback, a business's pending questions: ALREADY indexed since migration 17
-- (idx_quote_feedback_status ON quote_feedback (tenant_id, status) WHERE status = 'pending').
-- A second index on the same rows would only cost writes, so none is added.

-- The dashboard also asks, for a business the assistant is open for, "did any finished call
-- change?" (the count on the menu's assistant item). A call still under way writes its row every
-- few seconds and is not in this index, so those writes do not touch it.
CREATE INDEX IF NOT EXISTS assistant_calls_ended_updated_idx ON assistant_calls (tenant_id, updated_at DESC) WHERE status = 'ended';

-- ---------------------------------------------------------------------------------------------
-- D2. Grouped counts, counted in the database (not every row sent to the server to be counted)
-- ---------------------------------------------------------------------------------------------
-- Three small read-only functions. The server calls them with its own client, after it has checked
-- who is asking: nobody signed in, and no signed-in account, can call them (they are told which
-- business to count, so they must not be reachable by a client that could name another one).
-- They run with the caller's rights (no SECURITY DEFINER).
--   To go back: the web app before T-224 does not call them. To remove them:
--     DROP FUNCTION IF EXISTS public.quote_analytics_counts(TEXT);
--     DROP FUNCTION IF EXISTS public.quote_counts_for_tenants(TEXT[]);
--     DROP FUNCTION IF EXISTS public.quote_status_counts(TEXT);

-- The Analytics page's figures for one business. The rules are those of
-- packages/shared/src/quote-outcomes.ts, and a unit test (apps/web/src/__tests__/data-t224.test.ts)
-- reads THIS text and holds it to that code on every status:
--   a setup test is in no figure;
--   sent     = it has a sent time, or its status says it reached the customer;
--   opened   = it has an opened time, or its status says it was opened;
--   accepted = accepted or paid.
CREATE OR REPLACE FUNCTION public.quote_analytics_counts(p_tenant_id TEXT)
RETURNS TABLE (total_quotes BIGINT, quotes_sent BIGINT, quotes_viewed BIGINT, quotes_accepted BIGINT, quotes_paid BIGINT)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    count(*),
    count(*) FILTER (WHERE q.sent_at IS NOT NULL OR q.status::TEXT IN ('sent', 'viewed', 'feedback_received', 'revised', 'accepted', 'paid', 'declined', 'expired')),
    count(*) FILTER (WHERE q.viewed_at IS NOT NULL OR q.status::TEXT IN ('viewed', 'accepted', 'paid')),
    count(*) FILTER (WHERE q.status::TEXT IN ('accepted', 'paid')),
    count(*) FILTER (WHERE q.status::TEXT IN ('paid'))
  FROM quotes q
  WHERE q.tenant_id = p_tenant_id
    AND q.is_test IS NOT TRUE
$$;
REVOKE ALL ON FUNCTION public.quote_analytics_counts(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_analytics_counts(TEXT) TO service_role;

-- The platform owner's list of businesses: how many quotes each listed business has. Every quote
-- counts, as before (tests and every status); a business with none has no row.
CREATE OR REPLACE FUNCTION public.quote_counts_for_tenants(p_tenant_ids TEXT[])
RETURNS TABLE (tenant_id TEXT, quotes BIGINT)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT q.tenant_id, count(*)
    FROM quotes q
   WHERE q.tenant_id = ANY (p_tenant_ids)
   GROUP BY q.tenant_id
$$;
REVOKE ALL ON FUNCTION public.quote_counts_for_tenants(TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_counts_for_tenants(TEXT[]) TO service_role;

-- The platform owner's page of one business: its quotes by status. Every quote counts, as before.
CREATE OR REPLACE FUNCTION public.quote_status_counts(p_tenant_id TEXT)
RETURNS TABLE (status TEXT, quotes BIGINT)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT q.status::TEXT, count(*)
    FROM quotes q
   WHERE q.tenant_id = p_tenant_id
   GROUP BY q.status
$$;
REVOKE ALL ON FUNCTION public.quote_status_counts(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_status_counts(TEXT) TO service_role;

-- [T224-DATA-END]
