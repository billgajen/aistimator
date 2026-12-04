-- T-229: Murph answers phone calls (US and Canada first).
-- One file for the whole ticket. Additive only.
--
-- 1. phone_lines: one row per business that has a Murph number (a Twilio number we hold for it): the number,
--    which calls the business sends to it (the mode), the phone we ring first where the mode says so, and what
--    the last "Test it" found. A released number keeps its row (status 'released') so the business's history of
--    calls still reads. Server only: no signed-in or public client can read or write the table (every read and
--    write is the web app's, with the service key, after it has checked the business).
-- 2. assistant_calls.placed_on: a call can now be placed on 'phone'.
--
-- TO GO BACK:
--   DROP TABLE IF EXISTS phone_lines;
--   (placed_on: leave the wider check; a 'phone' row would otherwise break it)

CREATE TABLE IF NOT EXISTS phone_lines (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- E.164 ("+14155550100"); kept after release for the record
  number TEXT NOT NULL,
  -- Twilio's id of the number (PN...), needed to release it
  provider_sid TEXT,
  country TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  mode TEXT NOT NULL DEFAULT 'unanswered' CHECK (mode IN ('unanswered', 'all', 'after_hours', 'ring_first', 'murph_first')),
  -- the phone we ring before Murph ("Only after hours" in opening hours; "Ring my phone first"), E.164
  ring_phone TEXT,
  -- the business's own number that forwards to Murph (what "Test it" calls), E.164
  own_number TEXT,
  -- the last "Test it": { id, at, result: waiting|ok|hidden|not_reached|failed, providerSid }
  test_json JSONB,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE phone_lines IS 'T-229: a business''s Murph phone number (Twilio), how calls reach it, and its last test. Service role only.';

-- a number belongs to one business while it is active
CREATE UNIQUE INDEX IF NOT EXISTS phone_lines_active_number_idx ON phone_lines (number) WHERE status = 'active';

DROP TRIGGER IF EXISTS phone_lines_updated_at ON phone_lines;
CREATE TRIGGER phone_lines_updated_at
  BEFORE UPDATE ON phone_lines
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE phone_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON phone_lines FROM anon;
REVOKE ALL ON phone_lines FROM authenticated;
GRANT ALL ON phone_lines TO service_role;

ALTER TABLE assistant_calls DROP CONSTRAINT IF EXISTS assistant_calls_placed_on_check;
ALTER TABLE assistant_calls ADD CONSTRAINT assistant_calls_placed_on_check CHECK (placed_on IN ('estimate', 'quote_link', 'widget', 'portal', 'site', 'phone'));
