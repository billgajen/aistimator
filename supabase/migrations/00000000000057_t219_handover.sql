-- T-219: a proper handover, and the website's demo call.
--
-- ADDITIVE ONLY. Three columns on assistant_calls, one index, and two CHECKs that take one more
-- value each. No row that exists is changed, and nothing is removed.
--
-- A HANDOVER is what the assistant passes to the business when she cannot finish something herself
-- on a call: a call back, a message, an urgent problem, a complaint, a question the caller needs
-- answered, an estimate that could not be sent. There is at most one a call (a second thing on the
-- same call is added to it), so it is kept ON the call:
--   handover_json        who, what they want in one line, how urgent, what she already did, the
--                        exact next step, what the customer was told, and what became of the emails
--   handover_nudge_at    when the business is reminded if the call is still New (four working hours on)
--   handover_nudged_at   when that ONE reminder went (set by the write that claims it, so it goes once)
-- Its status is the call's own (business_status: new, called_back, done), so there is one status to keep.
-- Like the rest of a call's words, it is emptied after 90 days.

ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS handover_json JSONB;
ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS handover_nudge_at TIMESTAMPTZ;
ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS handover_nudged_at TIMESTAMPTZ;

COMMENT ON COLUMN assistant_calls.handover_json IS 'T-219: what she passed to the business from this call (who, what, urgency, what she did, the next step, what the customer was told). Null: nothing was passed on.';
COMMENT ON COLUMN assistant_calls.handover_nudge_at IS 'T-219: when the business is reminded, once, if this call is still New.';
COMMENT ON COLUMN assistant_calls.handover_nudged_at IS 'T-219: when that one reminder went.';

-- the reminders that are due: only calls with one still to send
CREATE INDEX IF NOT EXISTS assistant_calls_handover_nudge_idx ON assistant_calls (handover_nudge_at) WHERE handover_nudge_at IS NOT NULL AND handover_nudged_at IS NULL;

-- a business reads its own calls column by column (the cost is not for it): the handover is the business's to read
GRANT SELECT (handover_json, handover_nudge_at, handover_nudged_at) ON assistant_calls TO authenticated;

-- The website's demo call: a call with the example business, started from the marketing site. It
-- is kept like any call so that what it cost us is recorded, and it is its own kind so that it is
-- never counted as a customer's call, never listed for a business and never emailed about.
DO $$
BEGIN
  ALTER TABLE assistant_calls DROP CONSTRAINT IF EXISTS assistant_calls_kind_check;
  ALTER TABLE assistant_calls ADD CONSTRAINT assistant_calls_kind_check CHECK (kind IN ('customer', 'owner_test', 'call_back_form', 'demo'));
  ALTER TABLE assistant_calls DROP CONSTRAINT IF EXISTS assistant_calls_placed_on_check;
  ALTER TABLE assistant_calls ADD CONSTRAINT assistant_calls_placed_on_check CHECK (placed_on IN ('estimate', 'quote_link', 'widget', 'portal', 'site'));
END $$;
