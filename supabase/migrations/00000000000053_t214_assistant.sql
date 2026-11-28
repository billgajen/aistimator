-- T-214: the assistant (a web call answered by an AI assistant for a business).
--
-- This migration only ADDS: three tables and two nullable columns. Nothing that exists is renamed,
-- dropped or re-typed, and no existing row is changed (AD-104: no staging before launch). A
-- business the assistant is not open for (ASSISTANT_OPEN) has no row in any of the three tables
-- and nothing reads the new columns for it. Safe to run twice.

-- ---------- on a service and on a business ----------
-- "Typical job": the answers a typical price is worked out from, for a service priced per unit
-- (where the smallest answers would mislead). [{ "fieldId": "wall_area", "value": 400 }]. Null:
-- the smallest answers, or no typical price at all when those would mislead.
ALTER TABLE services ADD COLUMN IF NOT EXISTS typical_job_json JSONB;
-- "Based in": the town or city a business with no fixed area works from.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS based_in TEXT;

COMMENT ON COLUMN services.typical_job_json IS 'T-214: the answers the assistant''s typical price for this service is worked out from. Null: the smallest answers, or none.';
COMMENT ON COLUMN tenants.based_in IS 'T-214: the town or city the business is based in (Settings), used by the assistant when no service area is set.';

-- ---------- how a business has set her up ----------
CREATE TABLE IF NOT EXISTS assistant_settings (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('asn'),
  tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  -- OFF until the business turns her on
  enabled BOOLEAN NOT NULL DEFAULT false,
  prices_mode TEXT NOT NULL DEFAULT 'full' CHECK (prices_mode IN ('off', 'typical', 'full')),
  bookings BOOLEAN NOT NULL DEFAULT true,
  questions BOOLEAN NOT NULL DEFAULT true,
  advice BOOLEAN NOT NULL DEFAULT true,
  voice TEXT,
  greeting TEXT,
  urgent_text TEXT,
  -- the owner's first test call: the "Try your assistant" step
  tried_at TIMESTAMPTZ,
  -- the period ('202611', or 'total' for a free account) the "most of your minutes are used" email went for
  warned_period TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE assistant_settings IS 'T-214: how a business has set the assistant up. No row, or enabled false: customers do not see her.';

DROP TRIGGER IF EXISTS assistant_settings_updated_at ON assistant_settings;
CREATE TRIGGER assistant_settings_updated_at
  BEFORE UPDATE ON assistant_settings
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE assistant_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_settings FROM anon;
REVOKE ALL ON assistant_settings FROM authenticated;
GRANT SELECT ON assistant_settings TO authenticated;
GRANT ALL ON assistant_settings TO service_role;

DROP POLICY IF EXISTS "Businesses can view own assistant settings" ON assistant_settings;
CREATE POLICY "Businesses can view own assistant settings" ON assistant_settings
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------- calls ----------
-- One row a call. Audio is never stored. The transcript, the notes and the caller's details are
-- emptied after 90 days (the daily job); the row itself stays, because a free account's minutes
-- are counted for the life of the account.
CREATE TABLE IF NOT EXISTS assistant_calls (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('call'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- customer: a customer's call (counts against the plan's minutes); owner_test: the owner trying
  -- her from the portal (its own minutes); call_back_form: no call, the "Request a call-back" form
  kind TEXT NOT NULL CHECK (kind IN ('customer', 'owner_test', 'call_back_form')),
  -- where the call was started
  placed_on TEXT NOT NULL DEFAULT 'estimate' CHECK (placed_on IN ('estimate', 'quote_link', 'widget', 'portal')),
  -- the estimate the caller was looking at, and the request the call made
  quote_id TEXT REFERENCES quotes(id) ON DELETE SET NULL,
  made_quote_id TEXT REFERENCES quotes(id) ON DELETE SET NULL,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  engine TEXT,
  model TEXT,
  voice TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  -- by our own clock, and as counted (rounded up to ten seconds)
  seconds INTEGER NOT NULL DEFAULT 0 CHECK (seconds >= 0),
  billed_seconds INTEGER NOT NULL DEFAULT 0 CHECK (billed_seconds >= 0),
  end_reason TEXT,
  -- what came of it, in one word, and whether the business has something to do
  outcome TEXT,
  needs_action BOOLEAN NOT NULL DEFAULT false,
  contact_json JSONB,
  -- [{ "who": "caller" | "her", "at": 12.4, "text": "…" }]
  transcript_json JSONB,
  -- what her tools did in the call (an estimate given, a visit booked, a question she could not answer)
  events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes_json JSONB,
  notes_sent_at TIMESTAMPTZ,
  -- ours only: engine, seconds, tokens, dollars. Never shown to a business or a customer.
  cost_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE assistant_calls IS 'T-214: one row a call with the assistant. No audio. Transcript, notes and contact are emptied after 90 days; cost_json is the platform''s own.';

CREATE INDEX IF NOT EXISTS assistant_calls_tenant_idx ON assistant_calls (tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS assistant_calls_minutes_idx ON assistant_calls (tenant_id, kind, started_at);
CREATE INDEX IF NOT EXISTS assistant_calls_live_idx ON assistant_calls (last_seen_at) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS assistant_calls_made_quote_idx ON assistant_calls (made_quote_id) WHERE made_quote_id IS NOT NULL;

DROP TRIGGER IF EXISTS assistant_calls_updated_at ON assistant_calls;
CREATE TRIGGER assistant_calls_updated_at
  BEFORE UPDATE ON assistant_calls
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE assistant_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_calls FROM anon;
REVOKE ALL ON assistant_calls FROM authenticated;
-- a business reads its own calls; only the server writes one. The cost is not for a business:
-- the column is left out of what a signed-in business may select.
GRANT SELECT (id, tenant_id, kind, placed_on, quote_id, made_quote_id, booking_id, status, voice, started_at, ended_at, seconds, billed_seconds, end_reason, outcome, needs_action, contact_json, transcript_json, events_json, notes_json, created_at, updated_at) ON assistant_calls TO authenticated;
GRANT ALL ON assistant_calls TO service_role;

DROP POLICY IF EXISTS "Businesses can view own assistant calls" ON assistant_calls;
CREATE POLICY "Businesses can view own assistant calls" ON assistant_calls
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------- "Questions for you" ----------
-- What callers asked that she could not answer. The business answers once; the answer is used on
-- every later call.
CREATE TABLE IF NOT EXISTS assistant_answers (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('ans'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT,
  call_id TEXT REFERENCES assistant_calls(id) ON DELETE SET NULL,
  asked_count INTEGER NOT NULL DEFAULT 1,
  answered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE assistant_answers IS 'T-214: what callers asked that the assistant could not answer, and the business''s answer once it gives one.';

CREATE INDEX IF NOT EXISTS assistant_answers_tenant_idx ON assistant_answers (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS assistant_answers_updated_at ON assistant_answers;
CREATE TRIGGER assistant_answers_updated_at
  BEFORE UPDATE ON assistant_answers
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE assistant_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_answers FROM anon;
REVOKE ALL ON assistant_answers FROM authenticated;
GRANT SELECT ON assistant_answers TO authenticated;
GRANT ALL ON assistant_answers TO service_role;

DROP POLICY IF EXISTS "Businesses can view own assistant answers" ON assistant_answers;
CREATE POLICY "Businesses can view own assistant answers" ON assistant_answers
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));
