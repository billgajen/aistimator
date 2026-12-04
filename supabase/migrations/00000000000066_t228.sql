-- T-228: Google Calendar for a business's own calendar, written both ways.
-- One file for the whole ticket. Additive only.
--
-- 1. calendar_google: one row per business that has connected Google. The tokens are stored ENCRYPTED by the web
--    app (lib/calendar/google/crypto.ts); nothing in the database can read them. Server only: no signed-in or
--    public client can read or write the table (every read and write is the web app's, with the service key,
--    after it has checked the business). `busy_json` is the cache of the business's Google busy times that the
--    free-times engine reads (refreshed every five minutes by the worker's timer, and after a booking change).
-- 2. bookings: where a booking was written in Google, and the flag set when the business deleted or moved that
--    event in Google (a booking is never cancelled because of it: the flag asks the business what to do).
--
-- TO GO BACK:
--   DROP TABLE IF EXISTS calendar_google;
--   ALTER TABLE bookings DROP COLUMN IF EXISTS google_event_id, DROP COLUMN IF EXISTS google_calendar_id,
--     DROP COLUMN IF EXISTS google_flag, DROP COLUMN IF EXISTS google_flag_at, DROP COLUMN IF EXISTS google_synced_at,
--     DROP COLUMN IF EXISTS google_synced_change;

CREATE TABLE IF NOT EXISTS calendar_google (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- the Google account's main calendar id (its email address): shown as "Connected as ..."
  account TEXT,
  refresh_token_enc TEXT NOT NULL,
  access_token_enc TEXT,
  access_expires_at TIMESTAMPTZ,
  -- ok: working. reconnect: Google refused the token (revoked, expired, password changed); Google is then
  -- ignored (booking runs on Qolumns' own times) until the business connects again.
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'reconnect')),
  -- the calendars that count as busy, and the one Qolumns bookings are written to
  busy_calendar_ids TEXT[] NOT NULL DEFAULT ARRAY['primary'],
  write_calendar_id TEXT NOT NULL DEFAULT 'primary',
  -- the business's calendars as Google listed them at connect / last refresh: [{ id, name, primary }]
  calendars_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- show the titles of Google events in the calendar view (off: they read "Busy")
  show_titles BOOLEAN NOT NULL DEFAULT false,
  -- the busy-times cache: [{ s, e, t }] (start and end in ms, title), Qolumns' own events left out
  busy_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  busy_from TIMESTAMPTZ,
  busy_to TIMESTAMPTZ,
  refreshed_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE calendar_google IS 'T-228: a business''s Google Calendar connection (tokens encrypted by the web app) and its busy-times cache. Service role only.';

DROP TRIGGER IF EXISTS calendar_google_updated_at ON calendar_google;
CREATE TRIGGER calendar_google_updated_at
  BEFORE UPDATE ON calendar_google
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE calendar_google ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calendar_google FROM anon;
REVOKE ALL ON calendar_google FROM authenticated;
GRANT ALL ON calendar_google TO service_role;

CREATE INDEX IF NOT EXISTS calendar_google_status_idx ON calendar_google (status);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS google_event_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS google_calendar_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS google_flag TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS google_flag_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS google_synced_at TIMESTAMPTZ;
-- the change_count last written to Google: a booking whose count has moved on since is written again
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS google_synced_change INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_google_flag_check') THEN
    ALTER TABLE bookings ADD CONSTRAINT bookings_google_flag_check CHECK (google_flag IS NULL OR google_flag IN ('deleted', 'moved'));
  END IF;
END $$;

COMMENT ON COLUMN bookings.google_flag IS 'T-228: the business deleted (deleted) or moved (moved) this booking''s event in Google. The booking itself is unchanged.';
