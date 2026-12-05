-- T-231: UK phone lines. Additive only: one new table.
--
-- phone_registrations: a UK business's registration with the phone company that provides its Murph number.
-- UK phone rules make the business that uses a UK number register itself (a "regulatory bundle", its end-user
-- the business), so before a UK business gets a number we send its details for approval, and keep here what we
-- sent and where it stands. One row per business. Only what the approval needs is kept (details_json): business
-- name, company number (limited companies), website, address, and the authorised person's name, mobile and work
-- email. Identity documents, asked for only when a sole trader is refused for want of them, are held privately
-- in storage (id_files: their keys) and deleted once approved. Server only: no signed-in or public client can
-- read or write the table (every read and write is the web app's, with the service key, after it has checked
-- the business). Deleted with the business.
--
-- TO GO BACK:
--   DROP TABLE IF EXISTS phone_registrations;

CREATE TABLE IF NOT EXISTS phone_registrations (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- 'company' (a Companies House number) or 'sole_trader' (none)
  kind TEXT NOT NULL CHECK (kind IN ('company', 'sole_trader')),
  -- how it was sent: as a business, or (a sole trader asked for identity) as a person
  end_user_type TEXT NOT NULL DEFAULT 'business' CHECK (end_user_type IN ('business', 'individual')),
  details_json JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  -- the phone company's ids: the registration (BU...), the business (IT...), its address (AD...), its documents (RD...)
  bundle_sid TEXT,
  end_user_sid TEXT,
  address_sid TEXT,
  document_sids JSONB,
  -- a refusal as the business reads it: { message, field, needsId }
  refusal_json JSONB,
  needs_id BOOLEAN NOT NULL DEFAULT false,
  -- storage keys of identity documents, until approval
  id_files JSONB,
  submitted_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  -- when we last asked the phone company where it stands (the daily check, and the tab while waiting)
  checked_at TIMESTAMPTZ,
  -- the last status the business was emailed about (each is emailed once)
  emailed_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE phone_registrations IS 'T-231: a UK business''s registration for its Murph number (the phone company''s regulatory bundle), and where it stands. Service role only.';

CREATE UNIQUE INDEX IF NOT EXISTS phone_registrations_bundle_idx ON phone_registrations (bundle_sid) WHERE bundle_sid IS NOT NULL;

DROP TRIGGER IF EXISTS phone_registrations_updated_at ON phone_registrations;
CREATE TRIGGER phone_registrations_updated_at
  BEFORE UPDATE ON phone_registrations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE phone_registrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON phone_registrations FROM anon;
REVOKE ALL ON phone_registrations FROM authenticated;
GRANT ALL ON phone_registrations TO service_role;
