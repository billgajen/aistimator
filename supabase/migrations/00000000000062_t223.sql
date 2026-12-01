-- T-223: estimates are right, photos are optional, and the site can be found.
--
-- ADDITIVE ONLY. One wider check and new nullable columns. Nothing is renamed, dropped or re-typed,
-- and no existing row is changed. The web app and the worker of T-222 run unchanged against this
-- (they write only values the wider check still allows, and read none of the new columns), so it
-- goes first.
--
-- TO GO BACK: the web app and worker before T-223 ignore all of it. To remove it, see each part.

-- ---------------------------------------------------------------------------------------------
-- A3. Calibration learns only from what the business confirmed
-- ---------------------------------------------------------------------------------------------
-- measurement_examples.source said where a confirmed quantity came from, but a customer's own
-- answer on the public estimate page and a business's answer on site were both written as
-- 'clarification', so the worker could not tell them apart and learned from both (the 30 Nov
-- review, finding 3: three public answers could halve or double later estimates).
-- 'business' is the new value: written only by the signed-in business's own confirmation. The
-- worker now learns from 'business' and 'amendment' rows alone. Rows already here keep their
-- value and are no longer learned from (they cannot be told apart).
--   To go back: put the old check back after deleting the 'business' rows.
ALTER TABLE measurement_examples DROP CONSTRAINT IF EXISTS measurement_examples_source_check;
ALTER TABLE measurement_examples ADD CONSTRAINT measurement_examples_source_check
  CHECK (source IN ('clarification', 'amendment', 'business'));

COMMENT ON COLUMN measurement_examples.source IS 'Who confirmed the value. ''business'' (T-223): the signed-in business, the only kind calibration learns from, with ''amendment''. ''clarification'': a customer''s own answer (kept from before T-223, never learned from).';

-- ---------------------------------------------------------------------------------------------
-- E. Where a sign-up came from (written by the tracking part of the ticket, below this line)
-- ---------------------------------------------------------------------------------------------
-- Where a business came from (campaign tags, the site it came from as a host, the first page of
-- ours it opened) is ALREADY kept since T-189: tenants.signup_source, migration 45, AD-072. Nothing
-- of that changes here, and no second column is added for it.
--
-- New: the answer to the sign-up page's one optional question, "How did you hear about us?".
-- It holds the short id of one of six fixed choices (apps/web/src/lib/signup-heard.ts: email,
-- search, ai, social, friend, other), or NULL when the person chose nothing, which is allowed.
-- Never free text, nothing that identifies a person. The server cleans it twice (at sign-up, and
-- before it is written here when the address is confirmed), as it does the source.
--   To go back: the web app before T-223 neither reads nor writes it. To remove it:
--     DROP TRIGGER IF EXISTS tenants_signup_heard_guard ON tenants;
--     DROP FUNCTION IF EXISTS public.tenants_signup_heard_guard();
--     ALTER TABLE tenants DROP COLUMN IF EXISTS signup_heard_from;
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS signup_heard_from TEXT
  CHECK (signup_heard_from IS NULL OR char_length(signup_heard_from) BETWEEN 1 AND 40);

COMMENT ON COLUMN tenants.signup_heard_from IS 'T-223: the answer to "How did you hear about us?" at sign-up, as the id of one of six fixed choices (lib/signup-heard.ts). Null when not answered, and for a business from before T-223. Server-only.';

-- A business can change its own row, so it could write this itself. Only the service role may
-- (the same guard as signup_source, migration 45). It is for the owner's own reading; no product
-- behaviour depends on it.
CREATE OR REPLACE FUNCTION public.tenants_signup_heard_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' THEN
    IF TG_OP = 'INSERT' AND NEW.signup_heard_from IS NOT NULL THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND NEW.signup_heard_from IS DISTINCT FROM OLD.signup_heard_from THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tenants_signup_heard_guard ON tenants;
CREATE TRIGGER tenants_signup_heard_guard
  BEFORE INSERT OR UPDATE OF signup_heard_from ON tenants
  FOR EACH ROW
  EXECUTE FUNCTION tenants_signup_heard_guard();

COMMENT ON FUNCTION public.tenants_signup_heard_guard IS 'T-223: a business cannot write its own answer to "How did you hear about us?"; only the service role can';
