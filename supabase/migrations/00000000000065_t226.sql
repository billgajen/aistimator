-- T-226: countries, UK plans in pounds, service areas everywhere, the queued Murph and estimate-page fixes.
-- One file for the whole ticket. Additive only. Each part says how to go back.

-- ===== PART A+B (lead: country and the plan currency): begin =====
-- A: a business can be in any country (ISO 3166-1 alpha-2). `region` stays the MARKET (GB or US: which
--    templates and reference sizes); `country` is where the business is: money and dates, distance unit,
--    postcode, tax word and emergency number follow it (packages/shared/src/countries).
-- B: `billing_currency` is the currency a business pays its plan in: GBP for a business that signed up in
--    the United Kingdom, USD for everyone else. Set once, at sign-up, by the database; never by the
--    business (a guard below), so changing country later never changes what it pays. Existing businesses:
--    one with a Stripe customer keeps USD (what it has); the rest follow their market (GB -> GBP).
--
-- ADDITIVE: two nullable columns, two checks, one guard trigger, and handle_new_user() replaced by the same
-- function that also reads the country and currency chosen on the sign-up form.
--
-- TO GO BACK:
--   (put back handle_new_user() from 00000000000043_close_open_database_rules.sql, section 6)
--   DROP TRIGGER IF EXISTS tenants_billing_currency_guard ON tenants;
--   DROP FUNCTION IF EXISTS public.tenants_billing_currency_guard();
--   ALTER TABLE tenants DROP COLUMN IF EXISTS billing_currency, DROP COLUMN IF EXISTS country;

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS country TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_currency TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_country_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_country_check CHECK (country IS NULL OR country ~ '^[A-Z]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_billing_currency_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_billing_currency_check CHECK (billing_currency IS NULL OR billing_currency IN ('USD', 'GBP'));
  END IF;
END $$;

-- Every business before T-226 is in its market's own country
UPDATE tenants SET country = CASE WHEN region = 'GB' THEN 'GB' ELSE 'US' END WHERE country IS NULL;

-- What each existing business pays in: USD where Stripe already knows it (it keeps exactly what it has),
-- else its market's
UPDATE tenants t SET billing_currency = CASE
    WHEN EXISTS (SELECT 1 FROM subscriptions s WHERE s.tenant_id = t.id AND s.stripe_customer_id IS NOT NULL) THEN 'USD'
    WHEN t.region = 'GB' THEN 'GBP'
    ELSE 'USD'
  END
WHERE billing_currency IS NULL;

COMMENT ON COLUMN tenants.country IS 'T-226: where the business is, ISO 3166-1 alpha-2. Money and dates, distance unit, postcode, tax word and emergency number follow it. region stays the market (GB or US).';
COMMENT ON COLUMN tenants.billing_currency IS 'T-226: the currency the business pays its plan in (GBP for a UK sign-up, else USD). Set at sign-up by handle_new_user; server-only.';

-- The business can change its own row; it must not choose what it pays in
CREATE OR REPLACE FUNCTION public.tenants_billing_currency_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    IF TG_OP = 'UPDATE' AND NEW.billing_currency IS DISTINCT FROM OLD.billing_currency THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tenants_billing_currency_guard ON tenants;
CREATE TRIGGER tenants_billing_currency_guard
  BEFORE UPDATE OF billing_currency ON tenants
  FOR EACH ROW
  EXECUTE FUNCTION tenants_billing_currency_guard();

COMMENT ON FUNCTION public.tenants_billing_currency_guard IS 'T-226: a business cannot change the currency it pays its plan in; only the service role can';

-- The sign-up trigger, as migration 43 left it, now also reading the country and currency the sign-up form
-- sent (user metadata `country`, `currency`). Anything missing or of the wrong shape: the defaults as before
-- (region US, currency USD) and the country of that market.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  new_tenant_id TEXT;
  business_name TEXT;
  chosen_country TEXT;
  chosen_currency TEXT;
BEGIN
  -- Only proceed if user doesn't already have a profile (idempotency check)
  IF EXISTS (SELECT 1 FROM public.user_profiles WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

  -- Get business name from user metadata, default to email prefix
  business_name := COALESCE(
    NEW.raw_user_meta_data->>'business_name',
    split_part(NEW.email, '@', 1)
  );

  -- only a real country (ISO 3166-1, the list in packages/shared/src/countries/data.json) and a real currency
  -- (ISO 4217, the same lists the sign-up form offers); anything else is the default, as before
  chosen_country := upper(coalesce(NEW.raw_user_meta_data->>'country', ''));
  IF NOT chosen_country = ANY (ARRAY[
      'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD', 'BE',
      'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD',
      'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM',
      'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF',
      'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM', 'HN', 'HR', 'HT', 'HU',
      'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN',
      'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME',
      'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA',
      'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM',
      'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI',
      'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK',
      'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
      'VN', 'VU', 'WF', 'WS', 'XK', 'YE', 'YT', 'ZA', 'ZM', 'ZW'
    ]) THEN
    chosen_country := 'US';
  END IF;
  chosen_currency := upper(coalesce(NEW.raw_user_meta_data->>'currency', ''));
  IF NOT chosen_currency = ANY (ARRAY[
      'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BGN', 'BHD', 'BIF', 'BMD', 'BND', 'BOB', 'BRL',
      'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CAD', 'CDF', 'CHF', 'CLP', 'CNY', 'COP', 'CRC', 'CUC', 'CUP', 'CVE', 'CZK', 'DJF', 'DKK', 'DOP', 'DZD',
      'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL', 'GHS', 'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HRK', 'HTG', 'HUF', 'IDR',
      'ILS', 'INR', 'IQD', 'IRR', 'ISK', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KMF', 'KPW', 'KRW', 'KWD', 'KYD', 'KZT', 'LAK', 'LBP', 'LKR',
      'LRD', 'LSL', 'LYD', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO',
      'NOK', 'NPR', 'NZD', 'OMR', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN', 'PYG', 'QAR', 'RON', 'RSD', 'RUB', 'RWF', 'SAR', 'SBD', 'SCR', 'SDG',
      'SEK', 'SGD', 'SHP', 'SLE', 'SLL', 'SOS', 'SRD', 'SSP', 'STN', 'SVC', 'SYP', 'SZL', 'THB', 'TJS', 'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TWD',
      'TZS', 'UAH', 'UGX', 'USD', 'UYU', 'UZS', 'VES', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XCG', 'XDR', 'XOF', 'XPF', 'XSU', 'YER', 'ZAR', 'ZMW',
      'ZWG', 'ZWL'
    ]) THEN
    -- the country's own currency (ISO 4217, from the same data as the sign-up form), else USD
    chosen_currency := coalesce((SELECT m.currency FROM (VALUES
      ('AD','EUR'), ('AE','AED'), ('AF','AFN'), ('AG','XCD'), ('AI','XCD'), ('AL','ALL'), ('AM','AMD'), ('AO','AOA'), ('AR','ARS'), ('AS','USD'),
      ('AT','EUR'), ('AU','AUD'), ('AW','AWG'), ('AX','EUR'), ('AZ','AZN'), ('BA','BAM'), ('BB','BBD'), ('BD','BDT'), ('BE','EUR'), ('BF','XOF'),
      ('BG','BGN'), ('BH','BHD'), ('BI','BIF'), ('BJ','XOF'), ('BL','EUR'), ('BM','BMD'), ('BN','BND'), ('BO','BOB'), ('BQ','USD'), ('BR','BRL'),
      ('BS','BSD'), ('BT','BTN'), ('BV','NOK'), ('BW','BWP'), ('BY','BYN'), ('BZ','BZD'), ('CA','CAD'), ('CC','AUD'), ('CD','CDF'), ('CF','XAF'),
      ('CG','XAF'), ('CH','CHF'), ('CI','XOF'), ('CK','NZD'), ('CL','CLP'), ('CM','XAF'), ('CN','CNY'), ('CO','COP'), ('CR','CRC'), ('CU','CUP'),
      ('CV','CVE'), ('CW','XCG'), ('CX','AUD'), ('CY','EUR'), ('CZ','CZK'), ('DE','EUR'), ('DJ','DJF'), ('DK','DKK'), ('DM','XCD'), ('DO','DOP'),
      ('DZ','DZD'), ('EC','USD'), ('EE','EUR'), ('EG','EGP'), ('EH','MAD'), ('ER','ERN'), ('ES','EUR'), ('ET','ETB'), ('FI','EUR'), ('FJ','FJD'),
      ('FK','FKP'), ('FM','USD'), ('FO','DKK'), ('FR','EUR'), ('GA','XAF'), ('GB','GBP'), ('GD','XCD'), ('GE','GEL'), ('GF','EUR'), ('GG','GBP'),
      ('GH','GHS'), ('GI','GIP'), ('GL','DKK'), ('GM','GMD'), ('GN','GNF'), ('GP','EUR'), ('GQ','XAF'), ('GR','EUR'), ('GS','GBP'), ('GT','GTQ'),
      ('GU','USD'), ('GW','XOF'), ('GY','GYD'), ('HK','HKD'), ('HM','AUD'), ('HN','HNL'), ('HR','EUR'), ('HT','USD'), ('HU','HUF'), ('ID','IDR'),
      ('IE','EUR'), ('IL','ILS'), ('IM','GBP'), ('IN','INR'), ('IO','USD'), ('IQ','IQD'), ('IR','IRR'), ('IS','ISK'), ('IT','EUR'), ('JE','GBP'),
      ('JM','JMD'), ('JO','JOD'), ('JP','JPY'), ('KE','KES'), ('KG','KGS'), ('KH','KHR'), ('KI','AUD'), ('KM','KMF'), ('KN','XCD'), ('KP','KPW'),
      ('KR','KRW'), ('KW','KWD'), ('KY','KYD'), ('KZ','KZT'), ('LA','LAK'), ('LB','LBP'), ('LC','XCD'), ('LI','CHF'), ('LK','LKR'), ('LR','LRD'),
      ('LS','LSL'), ('LT','EUR'), ('LU','EUR'), ('LV','EUR'), ('LY','LYD'), ('MA','MAD'), ('MC','EUR'), ('MD','MDL'), ('ME','EUR'), ('MF','EUR'),
      ('MG','MGA'), ('MH','USD'), ('MK','MKD'), ('ML','XOF'), ('MM','MMK'), ('MN','MNT'), ('MO','MOP'), ('MP','USD'), ('MQ','EUR'), ('MR','MRU'),
      ('MS','XCD'), ('MT','EUR'), ('MU','MUR'), ('MV','MVR'), ('MW','MWK'), ('MX','MXN'), ('MY','MYR'), ('MZ','MZN'), ('NA','NAD'), ('NC','XPF'),
      ('NE','XOF'), ('NF','AUD'), ('NG','NGN'), ('NI','NIO'), ('NL','EUR'), ('NO','NOK'), ('NP','NPR'), ('NR','AUD'), ('NU','NZD'), ('NZ','NZD'),
      ('OM','OMR'), ('PA','USD'), ('PE','PEN'), ('PF','XPF'), ('PG','PGK'), ('PH','PHP'), ('PK','PKR'), ('PL','PLN'), ('PM','EUR'), ('PN','NZD'),
      ('PR','USD'), ('PS','JOD'), ('PT','EUR'), ('PW','USD'), ('PY','PYG'), ('QA','QAR'), ('RE','EUR'), ('RO','RON'), ('RS','RSD'), ('RU','RUB'),
      ('RW','RWF'), ('SA','SAR'), ('SB','SBD'), ('SC','SCR'), ('SD','SDG'), ('SE','SEK'), ('SG','SGD'), ('SH','SHP'), ('SI','EUR'), ('SJ','NOK'),
      ('SK','EUR'), ('SL','SLE'), ('SM','EUR'), ('SN','XOF'), ('SO','SOS'), ('SR','SRD'), ('SS','SSP'), ('ST','STN'), ('SV','USD'), ('SX','XCG'),
      ('SY','SYP'), ('SZ','SZL'), ('TC','USD'), ('TD','XAF'), ('TF','EUR'), ('TG','XOF'), ('TH','THB'), ('TJ','TJS'), ('TK','NZD'), ('TL','USD'),
      ('TM','TMT'), ('TN','TND'), ('TO','TOP'), ('TR','TRY'), ('TT','TTD'), ('TV','AUD'), ('TW','TWD'), ('TZ','TZS'), ('UA','UAH'), ('UG','UGX'),
      ('UM','USD'), ('US','USD'), ('UY','UYU'), ('UZ','UZS'), ('VA','EUR'), ('VC','XCD'), ('VE','VES'), ('VG','USD'), ('VI','USD'), ('VN','VND'),
      ('VU','VUV'), ('WF','XPF'), ('WS','WST'), ('XK','EUR'), ('YE','YER'), ('YT','EUR'), ('ZA','ZAR'), ('ZM','ZMW'), ('ZW','ZWG')
    ) AS m(country, currency) WHERE m.country = chosen_country), 'USD');
  END IF;

  -- Create tenant
  INSERT INTO public.tenants (name, country, region, currency, billing_currency)
  VALUES (
    business_name,
    chosen_country,
    CASE WHEN chosen_country = 'GB' THEN 'GB' ELSE 'US' END,
    chosen_currency,
    CASE WHEN chosen_country = 'GB' THEN 'GBP' ELSE 'USD' END
  )
  RETURNING id INTO new_tenant_id;

  -- Create user profile linked to tenant
  INSERT INTO public.user_profiles (id, tenant_id, role, display_name)
  VALUES (
    NEW.id,
    new_tenant_id,
    'owner',
    split_part(NEW.email, '@', 1)
  );

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;
-- ===== PART A+B: end =====

-- ===== PART C (service area): begin =====
-- C: a business sets its area by a postcode list (or counties/states, as before), by a distance from its
--    base, or both; a customer inside either counts as inside (packages/shared/src/service-area.ts).
--    service_area_mode / service_area_values are unchanged. The distance is five nullable columns:
--      service_area_base            the base address as the business typed it
--      service_area_base_lat/_lng   where it was found on a map when saved (null: not found; distance then
--                                   checks nobody, it never refuses on a guess)
--      service_area_radius          how far, above nought (null: no distance set)
--      service_area_radius_unit     'mi' or 'km', the business's country's unit when it was saved
--    "Both" needs no flag: a list mode plus a radius is both. Written only through the signed-in
--    business's own row (api/tenant/service-area), like the list; nothing here is secret or billed.
--
-- ADDITIVE: five nullable columns and their checks. Existing rows: all null, so every verdict is as today.
--
-- TO GO BACK:
--   ALTER TABLE tenants DROP COLUMN IF EXISTS service_area_base, DROP COLUMN IF EXISTS service_area_base_lat,
--     DROP COLUMN IF EXISTS service_area_base_lng, DROP COLUMN IF EXISTS service_area_radius,
--     DROP COLUMN IF EXISTS service_area_radius_unit;
--   (the checks go with their columns; roll the web app back first: it selects these columns)

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS service_area_base TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS service_area_base_lat DOUBLE PRECISION;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS service_area_base_lng DOUBLE PRECISION;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS service_area_radius NUMERIC;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS service_area_radius_unit TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_service_area_base_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_service_area_base_check CHECK (service_area_base IS NULL OR char_length(service_area_base) <= 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_service_area_point_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_service_area_point_check CHECK (
      (service_area_base_lat IS NULL AND service_area_base_lng IS NULL)
      OR (service_area_base_lat BETWEEN -90 AND 90 AND service_area_base_lng BETWEEN -180 AND 180)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_service_area_radius_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_service_area_radius_check CHECK (
      (service_area_radius IS NULL AND service_area_radius_unit IS NULL)
      OR (service_area_radius > 0 AND service_area_radius <= 1000 AND service_area_radius_unit IN ('mi', 'km'))
    );
  END IF;
END $$;

COMMENT ON COLUMN tenants.service_area_base IS 'T-226: the base address the service-area distance is measured from, as typed';
COMMENT ON COLUMN tenants.service_area_base_lat IS 'T-226: the base found on a map when saved; null = not found (distance then checks nobody)';
COMMENT ON COLUMN tenants.service_area_base_lng IS 'T-226: see service_area_base_lat';
COMMENT ON COLUMN tenants.service_area_radius IS 'T-226: the service-area distance; null = none. Inside it OR inside the postcode/county list is inside';
COMMENT ON COLUMN tenants.service_area_radius_unit IS 'T-226: mi or km, the business country''s unit when saved';
-- ===== PART C: end =====

-- ===== PART E (Murph): begin =====
-- E2: "Let customers call Murph from their estimate", one switch per business, OFF by default. Off, the
--     estimate page shows no call option ("Ask a question" stays); the website form and the quote link are
--     not changed by it. Every business that exists now starts with it OFF too (the owner's ticket: off by
--     default), so a business that has calls on its estimates today loses them until it switches this on.
--     The business changes it in the Assistant's Settings tab, through the server (service role), as its
--     other switches: a signed-in client can only read assistant_settings (migration 53), so no guard.
--
-- ADDITIVE: one column with a default.
--
-- TO GO BACK:
--   ALTER TABLE assistant_settings DROP COLUMN IF EXISTS estimate_calls;
--   (a web app of T-226 reads a missing column as off: estimate pages then show no call option)

ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS estimate_calls BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN assistant_settings.estimate_calls IS 'T-226: customers may call Murph from their estimate page. Off by default; the website form and quote link do not depend on it.';
-- ===== PART E: end =====

-- ===== PART G (cookie consent): begin =====
-- G: a business in the UK, the EU/EEA or Switzerland is sent to Meta by the server (CompleteRegistration,
--    Subscribe) only if it accepted marketing cookies. Its choice is the one it made on the sign-up page
--    (the cookie banner, or the form's own question), carried in the user's metadata
--    (`signup_marketing_consent`) like `signup_heard_from`, and written here once, when the address is
--    confirmed, by the server (lib/signup-choices.ts). Null = never asked (a business from before T-226, or
--    a country where nobody is asked): the server then sends only where no consent is needed
--    (lib/meta-capi.ts, `metaConsentAllows`).
--
-- ADDITIVE: two nullable columns, one check, one guard trigger. Existing rows: null.
--
-- TO GO BACK:
--   DROP TRIGGER IF EXISTS tenants_marketing_consent_guard ON tenants;
--   DROP FUNCTION IF EXISTS public.tenants_marketing_consent_guard();
--   ALTER TABLE tenants DROP COLUMN IF EXISTS marketing_consent, DROP COLUMN IF EXISTS marketing_consent_at;
--   (roll the web app back first: the Stripe webhook selects these columns)

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS marketing_consent TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS marketing_consent_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_marketing_consent_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_marketing_consent_check CHECK (marketing_consent IS NULL OR marketing_consent IN ('accepted', 'rejected'));
  END IF;
END $$;

COMMENT ON COLUMN tenants.marketing_consent IS 'T-226: accepted or rejected, the marketing-cookie choice made at sign-up; null = never asked. Server-side Meta events for a UK/EU/EEA/CH business are sent only when accepted. Server-only.';
COMMENT ON COLUMN tenants.marketing_consent_at IS 'T-226: when marketing_consent was recorded. Server-only.';

-- A business can change its own row; it must not write its consent record itself (the record is what the
-- person chose in the browser, written by the server). Only the service role may.
CREATE OR REPLACE FUNCTION public.tenants_marketing_consent_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    IF TG_OP = 'INSERT' AND (NEW.marketing_consent IS NOT NULL OR NEW.marketing_consent_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (NEW.marketing_consent IS DISTINCT FROM OLD.marketing_consent
                               OR NEW.marketing_consent_at IS DISTINCT FROM OLD.marketing_consent_at) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tenants_marketing_consent_guard ON tenants;
CREATE TRIGGER tenants_marketing_consent_guard
  BEFORE INSERT OR UPDATE OF marketing_consent, marketing_consent_at ON tenants
  FOR EACH ROW
  EXECUTE FUNCTION tenants_marketing_consent_guard();

COMMENT ON FUNCTION public.tenants_marketing_consent_guard IS 'T-226: a business cannot write its own marketing-consent record; only the service role can';
-- ===== PART G: end =====

-- ===== PART H (reliability: email bounces): begin =====
-- T-226 (H4, review 1.15b): an address the email service reports as bounced (for good) or as having
-- marked our email as spam is kept here, and is not emailed again. Written by the server only (the
-- Postmark webhook, /api/webhooks/postmark); read by the server only, beside each send and for the
-- quote page's one line. One row an address: the address in lower case, why, and when.
-- To go back: DROP TABLE IF EXISTS email_suppressions; (nothing else reads it; emails then go as before)
CREATE TABLE IF NOT EXISTS email_suppressions (
  email TEXT PRIMARY KEY CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 320),
  reason TEXT NOT NULL CHECK (reason IN ('bounced', 'spam_complaint')),
  -- the email service's own kind of bounce ('HardBounce' …), for the record; never a message's text
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE email_suppressions IS 'T-226: addresses not to email again (a hard bounce or a spam complaint reported by the email service). Server only: written by the Postmark webhook, read beside each send and by the quote page. A row is removed when the email service reports the address reactivated.';

ALTER TABLE email_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON email_suppressions FROM anon;
REVOKE ALL ON email_suppressions FROM authenticated;
GRANT ALL ON email_suppressions TO service_role;
-- (no policy: no signed-in account reads or writes it)
-- ===== PART H: end =====
