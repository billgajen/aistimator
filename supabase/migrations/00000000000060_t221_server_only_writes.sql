-- T-221 (part two of two): what only the NEW web app can live with. It goes AFTER the web app of
-- T-221 is live: the web app before it wrote a quote's status and link with the signed-in user's own
-- client, and read calendar_settings that way, so applying this first would have broken approving,
-- resending and the Home page for the minutes in between.
--
-- TIGHTENING ONLY. Nothing is renamed, dropped or re-typed, and no value of any existing row changes.
--
-- 1. quotes: a signed-in account can no longer set a quote's SYSTEM columns through the database
--    API: whose it is, its status, its link, its PDF, whether it is a test, when the customer saw,
--    accepted, paid for or declined it, and who approved it. The server sets them, with its own
--    client. A signed-in account may still change the rest of its own quotes (notes, the edited
--    price, the final invoice), as the portal's routes do. It can no longer add or delete a quote
--    directly either: both go through the server.
-- 2. bookings and calendar_settings: no direct inserts or updates. Every write goes through the
--    server's functions (calendar_book, calendar_move, calendar_cancel, and the portal's routes),
--    which is where the gap between visits, the most in a day and the cut-off are kept.
--    calendar_settings is no longer readable as a whole: the feed's secret is not among the columns
--    a signed-in account may read.
--
-- TO GO BACK to the web app before T-221, undo this first:
--   DROP TRIGGER IF EXISTS quotes_system_guard ON quotes;
--   GRANT INSERT, DELETE ON quotes TO authenticated;
--   GRANT SELECT, INSERT, UPDATE ON bookings, calendar_settings TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- 1. a quote's system columns
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION quotes_system_guard() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.quote_request_id IS DISTINCT FROM OLD.quote_request_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.quote_token_hash IS DISTINCT FROM OLD.quote_token_hash
       OR NEW.previous_token_hash IS DISTINCT FROM OLD.previous_token_hash
       OR NEW.link_token_hashes IS DISTINCT FROM OLD.link_token_hashes
       OR NEW.token_expires_at IS DISTINCT FROM OLD.token_expires_at
       OR NEW.pdf_asset_id IS DISTINCT FROM OLD.pdf_asset_id
       OR NEW.is_test IS DISTINCT FROM OLD.is_test
       OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
       OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
       OR NEW.viewed_at IS DISTINCT FROM OLD.viewed_at
       OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.declined_at IS DISTINCT FROM OLD.declined_at
       OR NEW.acceptance_json IS DISTINCT FROM OLD.acceptance_json
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_via IS DISTINCT FROM OLD.approved_via
       OR NEW.review_hold IS DISTINCT FROM OLD.review_hold
    THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS quotes_system_guard ON quotes;
-- It runs after the triggers that are named before it (quotes_inherit_demo puts is_demo back by itself;
-- quotes_keep_link_tokens only acts when the link's hash changes, which this then refuses anyway).
CREATE TRIGGER quotes_system_guard
  BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION quotes_system_guard();

REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER ON quotes FROM authenticated;
REVOKE ALL ON quotes FROM anon;

-- ---------------------------------------------------------------------------------------------
-- 2. the calendar
-- ---------------------------------------------------------------------------------------------
REVOKE ALL ON bookings FROM authenticated;
GRANT SELECT ON bookings TO authenticated;

REVOKE ALL ON calendar_settings FROM authenticated;
DO $$
DECLARE
  cols TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'calendar_settings' AND column_name NOT IN ('feed_secret_hash');
  EXECUTE format('GRANT SELECT (%s) ON calendar_settings TO authenticated', cols);
END;
$$;
