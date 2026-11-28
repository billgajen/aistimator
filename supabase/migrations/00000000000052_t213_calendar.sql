-- T-213: the calendar. A business sets its availability once; a customer who accepts picks a real
-- arrival window from its free times; the business sees its bookings.
--
-- This migration only ADDS: two tables, two nullable columns, three functions. Nothing that exists
-- is renamed, dropped or re-typed, and no existing row is changed (the owner's decision, 28 Nov
-- 2026: there is no staging environment before launch, AD-104). A business the calendar is not
-- open for (CALENDAR_OPEN) has no row in either table and nothing reads the new columns for it.
-- Safe to run twice.

-- An exclusion constraint over "same business" and "overlapping time" needs this (it gives the
-- text column an index type that can sit beside a time range).
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- ---------- time needed ----------
-- A short key from the shared list (packages/shared/src/time-needed.ts): 30m, 2h, 3d, longer.
-- Null on a service means the default (2 hours). Null on a quote means "its services' times added
-- together"; a value is what the business set when it approved that quote.
ALTER TABLE services ADD COLUMN IF NOT EXISTS time_needed TEXT;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS time_needed TEXT;

COMMENT ON COLUMN services.time_needed IS 'T-213: "Time to allow" for this service, a key such as 30m, 2h, 3d or longer. Null is the default (2 hours).';
COMMENT ON COLUMN quotes.time_needed IS 'T-213: the time this quote needs, set by the business at approval. Null means its services'' times added together.';

-- ---------- availability: one calendar per business ----------
CREATE TABLE IF NOT EXISTS calendar_settings (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('cal'),
  tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  -- seven days, Sunday first: [{ "open": true, "start": 480, "end": 1020 }, ...] (minutes from midnight)
  week_json JSONB NOT NULL,
  window_kind TEXT NOT NULL DEFAULT 'two_hours' CHECK (window_kind IN ('one_hour', 'two_hours', 'half_day')),
  notice TEXT NOT NULL DEFAULT 'tomorrow',
  horizon_weeks INTEGER NOT NULL DEFAULT 4 CHECK (horizon_weeks BETWEEN 1 AND 52),
  gap_minutes INTEGER NOT NULL DEFAULT 30 CHECK (gap_minutes BETWEEN 0 AND 60),
  max_per_day INTEGER CHECK (max_per_day IS NULL OR max_per_day >= 1),
  -- [{ "from": "2026-12-24", "to": "2026-12-26", "note": "..." }]
  days_off_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  customers_pick BOOLEAN NOT NULL DEFAULT true,
  remind_customers BOOLEAN NOT NULL DEFAULT true,
  cutoff_hours INTEGER NOT NULL DEFAULT 24 CHECK (cutoff_hours >= 0),
  -- null until the business has saved its availability once: customers see no change until then
  saved_at TIMESTAMPTZ,
  -- the private calendar feed: only the hash of its secret is kept
  feed_secret_hash TEXT UNIQUE,
  feed_made_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE calendar_settings IS 'T-213: a business''s availability (one calendar per business). No row, or saved_at null: customers see no change.';

DROP TRIGGER IF EXISTS calendar_settings_updated_at ON calendar_settings;
CREATE TRIGGER calendar_settings_updated_at
  BEFORE UPDATE ON calendar_settings
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE calendar_settings ENABLE ROW LEVEL SECURITY;
-- nobody who is not signed in reads or writes it; a signed-in business only its own row (the policies below)
REVOKE ALL ON calendar_settings FROM anon;
REVOKE ALL ON calendar_settings FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON calendar_settings TO authenticated;
GRANT ALL ON calendar_settings TO service_role;

DROP POLICY IF EXISTS "Businesses can view own calendar settings" ON calendar_settings;
CREATE POLICY "Businesses can view own calendar settings" ON calendar_settings
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "Businesses can add own calendar settings" ON calendar_settings;
CREATE POLICY "Businesses can add own calendar settings" ON calendar_settings
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "Businesses can change own calendar settings" ON calendar_settings;
CREATE POLICY "Businesses can change own calendar settings" ON calendar_settings
  FOR UPDATE TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------- bookings and blocked time ----------
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('bkg'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- optional: the call assistant (T-214) can book a visit before any quote exists
  quote_id TEXT REFERENCES quotes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('job', 'visit', 'call_back', 'block')),
  source TEXT NOT NULL CHECK (source IN ('estimate', 'assistant', 'business')),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  -- the arrival window the customer picked, and when the job's busy time ends. All UTC.
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  busy_until TIMESTAMPTZ NOT NULL,
  time_needed TEXT,
  cancelled_by TEXT CHECK (cancelled_by IS NULL OR cancelled_by IN ('customer', 'business')),
  cancelled_at TIMESTAMPTZ,
  -- goes up by one each time the booking is moved or cancelled: a calendar invite's SEQUENCE
  change_count INTEGER NOT NULL DEFAULT 0,
  reminder_sent_at TIMESTAMPTZ,
  -- for a booking with no quote
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  address TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bookings_times_in_order CHECK (window_end > window_start AND busy_until >= window_end),
  -- THE rule: two booked rows of one business can never overlap. The database refuses the second,
  -- whoever writes it and however close together the two arrive.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    tenant_id WITH =,
    tstzrange(window_start, busy_until, '[)') WITH &&
  ) WHERE (status = 'booked')
);

COMMENT ON TABLE bookings IS 'T-213: booked and blocked time on a business''s calendar. Booked rows of one business cannot overlap (bookings_no_overlap).';

CREATE INDEX IF NOT EXISTS bookings_tenant_start_idx ON bookings (tenant_id, window_start) WHERE status = 'booked';
CREATE INDEX IF NOT EXISTS bookings_quote_idx ON bookings (quote_id) WHERE quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bookings_reminder_idx ON bookings (window_start) WHERE status = 'booked' AND reminder_sent_at IS NULL;
-- a quote has at most one live booking
CREATE UNIQUE INDEX IF NOT EXISTS bookings_one_per_quote ON bookings (quote_id) WHERE status = 'booked' AND quote_id IS NOT NULL;

DROP TRIGGER IF EXISTS bookings_updated_at ON bookings;
CREATE TRIGGER bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- A booking's quote is always the same business's quote
CREATE OR REPLACE FUNCTION public.bookings_same_business()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.quote_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.id = NEW.quote_id AND q.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_same_business ON bookings;
CREATE TRIGGER bookings_same_business
  BEFORE INSERT OR UPDATE OF quote_id, tenant_id ON bookings
  FOR EACH ROW
  EXECUTE FUNCTION bookings_same_business();

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bookings FROM anon;
REVOKE ALL ON bookings FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON bookings TO authenticated;
GRANT ALL ON bookings TO service_role;

DROP POLICY IF EXISTS "Businesses can view own bookings" ON bookings;
CREATE POLICY "Businesses can view own bookings" ON bookings
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "Businesses can add own bookings" ON bookings;
CREATE POLICY "Businesses can add own bookings" ON bookings
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "Businesses can change own bookings" ON bookings;
CREATE POLICY "Businesses can change own bookings" ON bookings
  FOR UPDATE TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------- booking, in one step ----------
-- Is there anything in the way of this time? Other bookings keep the travel gap free on both
-- sides; blocked time is exactly what the business typed. A block itself needs no gap.
CREATE OR REPLACE FUNCTION public.calendar_in_the_way(
  p_tenant_id TEXT,
  p_kind TEXT,
  p_window_start TIMESTAMPTZ,
  p_busy_until TIMESTAMPTZ,
  p_gap_minutes INTEGER,
  p_ignore_id TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.tenant_id = p_tenant_id
      AND b.status = 'booked'
      AND b.id IS DISTINCT FROM p_ignore_id
      AND (
        CASE WHEN b.kind = 'block' OR p_kind = 'block'
          THEN b.window_start < p_busy_until AND b.busy_until > p_window_start
          ELSE b.window_start < p_busy_until + make_interval(mins => coalesce(p_gap_minutes, 0))
           AND b.busy_until + make_interval(mins => coalesce(p_gap_minutes, 0)) > p_window_start
        END
      )
  );
$$;

-- Book a time. One business books one thing at a time (a lock held to the end of the
-- transaction), so two customers who press at the same moment are taken in turn and the second is
-- told the time has gone. With p_accept given, the quote is accepted in the SAME step: the booking
-- and the acceptance happen together or not at all.
--
-- Answers { ok: true, booking_id, accepted_at } or { ok: false, code }:
--   taken           something is in the way, or the day has its most bookings
--   not_acceptable  the quote was accepted, declined or changed in the meantime
CREATE OR REPLACE FUNCTION public.calendar_book(
  p_tenant_id TEXT,
  p_quote_id TEXT,
  p_kind TEXT,
  p_source TEXT,
  p_window_start TIMESTAMPTZ,
  p_window_end TIMESTAMPTZ,
  p_busy_until TIMESTAMPTZ,
  p_gap_minutes INTEGER,
  p_max_per_day INTEGER,
  p_day_start TIMESTAMPTZ,
  p_day_end TIMESTAMPTZ,
  p_time_needed TEXT,
  p_contact JSONB,
  p_accept JSONB,
  p_expected_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_id TEXT;
  v_now TIMESTAMPTZ := date_trunc('milliseconds', clock_timestamp());
  v_rows INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('calendar:' || p_tenant_id, 0));

  IF calendar_in_the_way(p_tenant_id, p_kind, p_window_start, p_busy_until, p_gap_minutes, NULL) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'taken');
  END IF;
  IF p_kind <> 'block' AND p_max_per_day IS NOT NULL AND (
    SELECT count(*) FROM bookings b
    WHERE b.tenant_id = p_tenant_id AND b.status = 'booked' AND b.kind <> 'block'
      AND b.window_start < p_day_end AND b.busy_until > p_day_start
  ) >= p_max_per_day THEN
    RETURN jsonb_build_object('ok', false, 'code', 'taken');
  END IF;

  BEGIN
    IF p_accept IS NOT NULL THEN
      UPDATE quotes
        SET status = 'accepted', accepted_at = v_now, acceptance_json = p_accept
        WHERE id = p_quote_id AND tenant_id = p_tenant_id AND accepted_at IS NULL AND status::text = p_expected_status;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows <> 1 THEN
        RETURN jsonb_build_object('ok', false, 'code', 'not_acceptable');
      END IF;
    END IF;

    INSERT INTO bookings (tenant_id, quote_id, kind, source, window_start, window_end, busy_until, time_needed,
                          contact_name, contact_email, contact_phone, address, note)
    VALUES (p_tenant_id, p_quote_id, p_kind, p_source, p_window_start, p_window_end, p_busy_until, p_time_needed,
            p_contact ->> 'name', p_contact ->> 'email', p_contact ->> 'phone', p_contact ->> 'address', p_contact ->> 'note')
    RETURNING id INTO v_id;
  EXCEPTION
    -- the constraint itself said no (bookings_no_overlap, or the quote already has a booking):
    -- everything in this block is undone, the acceptance included
    WHEN exclusion_violation OR unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'code', 'taken');
  END;

  RETURN jsonb_build_object('ok', true, 'booking_id', v_id, 'accepted_at', v_now);
END;
$$;

-- Move a booking to another time, by the same rules. The change counter goes up (the invite that
-- follows updates the same calendar entry) and the reminder is due again for the new time.
CREATE OR REPLACE FUNCTION public.calendar_move(
  p_tenant_id TEXT,
  p_booking_id TEXT,
  p_window_start TIMESTAMPTZ,
  p_window_end TIMESTAMPTZ,
  p_busy_until TIMESTAMPTZ,
  p_gap_minutes INTEGER,
  p_max_per_day INTEGER,
  p_day_start TIMESTAMPTZ,
  p_day_end TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_kind TEXT;
  v_count INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('calendar:' || p_tenant_id, 0));

  SELECT b.kind INTO v_kind FROM bookings b
    WHERE b.id = p_booking_id AND b.tenant_id = p_tenant_id AND b.status = 'booked' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;

  IF calendar_in_the_way(p_tenant_id, v_kind, p_window_start, p_busy_until, p_gap_minutes, p_booking_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'taken');
  END IF;
  IF v_kind <> 'block' AND p_max_per_day IS NOT NULL AND (
    SELECT count(*) FROM bookings b
    WHERE b.tenant_id = p_tenant_id AND b.status = 'booked' AND b.kind <> 'block' AND b.id <> p_booking_id
      AND b.window_start < p_day_end AND b.busy_until > p_day_start
  ) >= p_max_per_day THEN
    RETURN jsonb_build_object('ok', false, 'code', 'taken');
  END IF;

  BEGIN
    UPDATE bookings
      SET window_start = p_window_start, window_end = p_window_end, busy_until = p_busy_until,
          change_count = change_count + 1, reminder_sent_at = NULL
      WHERE id = p_booking_id
      RETURNING change_count INTO v_count;
  EXCEPTION
    WHEN exclusion_violation THEN
      RETURN jsonb_build_object('ok', false, 'code', 'taken');
  END;

  RETURN jsonb_build_object('ok', true, 'booking_id', p_booking_id, 'change_count', v_count);
END;
$$;

-- Cancel a booking: the time is free again at once. The quote it belongs to is not touched.
CREATE OR REPLACE FUNCTION public.calendar_cancel(p_tenant_id TEXT, p_booking_id TEXT, p_by TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE bookings
    SET status = 'cancelled', cancelled_by = p_by, cancelled_at = NOW(), change_count = change_count + 1
    WHERE id = p_booking_id AND tenant_id = p_tenant_id AND status = 'booked'
    RETURNING change_count INTO v_count;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  RETURN jsonb_build_object('ok', true, 'booking_id', p_booking_id, 'change_count', v_count);
END;
$$;

COMMENT ON FUNCTION public.calendar_book IS 'T-213: book a time for a business, one at a time; with p_accept the quote is accepted in the same step';
COMMENT ON FUNCTION public.calendar_move IS 'T-213: move a booking by the same rules as booking one';
COMMENT ON FUNCTION public.calendar_cancel IS 'T-213: cancel a booking; its time is free again';

-- Only our servers book, move and cancel (the routes check who is asking first)
REVOKE ALL ON FUNCTION public.calendar_in_the_way(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.calendar_book(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.calendar_move(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.calendar_cancel(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_in_the_way(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.calendar_book(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB, JSONB, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.calendar_move(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.calendar_cancel(TEXT, TEXT, TEXT) TO service_role;
