-- T-217: the start screen, booking a visit without an estimate, and an email that was refused.
--
-- This migration only ADDS: four columns, each with a default or nullable, and one more allowed
-- word in each of two lists. Nothing that exists is renamed, dropped or re-typed, and no existing
-- row's values change (AD-104: no staging before launch). Safe to run twice.

-- ---------- a visit booked without an estimate ----------
-- "Customers can book a visit without an estimate": on by default. It takes effect only for a
-- business whose calendar is open and whose availability is saved, like everything else here.
ALTER TABLE calendar_settings ADD COLUMN IF NOT EXISTS visits_bookable BOOLEAN NOT NULL DEFAULT true;
-- "Visit length": 30, 45 or 60 minutes.
ALTER TABLE calendar_settings ADD COLUMN IF NOT EXISTS visit_minutes INTEGER NOT NULL DEFAULT 60;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_settings_visit_minutes_check') THEN
    ALTER TABLE calendar_settings ADD CONSTRAINT calendar_settings_visit_minutes_check CHECK (visit_minutes IN (30, 45, 60));
  END IF;
END $$;

COMMENT ON COLUMN calendar_settings.visits_bookable IS 'T-217: customers can book a visit from the quote link or the website form, without an estimate first.';
COMMENT ON COLUMN calendar_settings.visit_minutes IS 'T-217: how long such a visit is given: 30, 45 or 60 minutes.';

-- Who made a booking: one more word, "customer" (a visit booked from the quote link or the form).
-- The list is widened, never narrowed: every row that exists still passes it.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_source_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_source_check CHECK (source IN ('estimate', 'assistant', 'business', 'customer'));

-- ---------- which choice a visitor picked on the start screen ----------
-- The existing count of what the form is used for gains one event. Widened, never narrowed.
ALTER TABLE widget_analytics DROP CONSTRAINT IF EXISTS widget_analytics_event_check;
ALTER TABLE widget_analytics ADD CONSTRAINT widget_analytics_event_check CHECK (event IN ('widget_opened', 'widget_completed', 'widget_abandoned', 'start_choice'));

-- ---------- an email the email service refused ----------
-- What became of the email with a call's notes, and of the "something to confirm" email:
-- { "state": "sent" | "refused" | "failed", "why": "inactive" | "other", "at": "…", "retried_at": "…" }.
-- Null: nothing was due, or it was sent before this was kept. A refused email is never "sent".
ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS notes_email_json JSONB;
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS knowledge_email_json JSONB;

COMMENT ON COLUMN assistant_calls.notes_email_json IS 'T-217: what became of the email with this call''s notes: sent, refused by the email service, or failed. Tried once more later when refused.';
COMMENT ON COLUMN assistant_settings.knowledge_email_json IS 'T-217: what became of the last "something to confirm" email.';
