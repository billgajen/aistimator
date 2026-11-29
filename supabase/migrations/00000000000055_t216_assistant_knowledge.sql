-- T-216: the assistant's guided setup, what she knows, and a status on each call.
--
-- This migration only ADDS: three tables and seven nullable (or defaulted) columns. Nothing that
-- exists is renamed, dropped or re-typed, and no existing row's values change (AD-104: no staging
-- before launch). A business the assistant is not open for (ASSISTANT_OPEN) has no row in any of
-- the three tables and nothing reads the new columns for it. Safe to run twice.

-- ---------- on a business ----------
-- The business's own website, kept when it gives one (services setup, or the assistant's setup),
-- so the next place that asks for it can fill it in.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS website_url TEXT;
COMMENT ON COLUMN tenants.website_url IS 'T-216: the business''s own website, as it typed it. Used to fill in "Read my website".';

-- ---------- her setup ----------
-- setup_json: where the guided first setup has got to: { "step": 1..7, "none": true when the
-- business said it has no website, document or notes }. setup_done_at: when the setup was
-- finished (she was switched on at its last step). A row with enabled true and no setup_done_at
-- is a business that had her on before the setup existed: it is treated as set up.
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS setup_json JSONB;
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS setup_done_at TIMESTAMPTZ;
-- The business's own notes for her, free text.
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS notes_text TEXT;
-- When the "there is something new to confirm" email last went (one after a monthly re-read).
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS knowledge_told_at TIMESTAMPTZ;

COMMENT ON COLUMN assistant_settings.setup_json IS 'T-216: progress through the guided first setup: { step, none }.';
COMMENT ON COLUMN assistant_settings.setup_done_at IS 'T-216: when the guided setup was finished. Null with enabled true: she was on before the setup existed.';
COMMENT ON COLUMN assistant_settings.notes_text IS 'T-216: the business''s own notes for the assistant. Used in her instructions, under a cap.';
COMMENT ON COLUMN assistant_settings.knowledge_told_at IS 'T-216: when the business was last emailed that there are new facts to confirm.';

-- ---------- what she reads ----------
-- One row for the business's website, one for each uploaded document.
CREATE TABLE IF NOT EXISTS assistant_sources (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('src'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('website', 'document')),
  -- a document's file name, or the website's address without the scheme
  name TEXT NOT NULL,
  url TEXT,
  -- a document's object in private storage; removed with the row
  r2_key TEXT,
  content_type TEXT,
  size_bytes INTEGER,
  -- waiting: the file is on its way; reading; done; failed (with the reason, in words for the business)
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'reading', 'done', 'failed')),
  reason TEXT,
  pages_done INTEGER NOT NULL DEFAULT 0,
  pages_total INTEGER NOT NULL DEFAULT 0,
  text_chars INTEGER NOT NULL DEFAULT 0,
  read_at TIMESTAMPTZ,
  -- when its facts were last drawn from its text
  learned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE assistant_sources IS 'T-216: what a business has given the assistant to read: its website, and uploaded documents (files private in storage).';

CREATE INDEX IF NOT EXISTS assistant_sources_tenant_idx ON assistant_sources (tenant_id, created_at);
-- one website a business
CREATE UNIQUE INDEX IF NOT EXISTS assistant_sources_one_website_idx ON assistant_sources (tenant_id) WHERE kind = 'website';
CREATE INDEX IF NOT EXISTS assistant_sources_reread_idx ON assistant_sources (read_at) WHERE kind = 'website';

DROP TRIGGER IF EXISTS assistant_sources_updated_at ON assistant_sources;
CREATE TRIGGER assistant_sources_updated_at
  BEFORE UPDATE ON assistant_sources
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE assistant_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_sources FROM anon;
REVOKE ALL ON assistant_sources FROM authenticated;
GRANT SELECT ON assistant_sources TO authenticated;
GRANT ALL ON assistant_sources TO service_role;

DROP POLICY IF EXISTS "Businesses can view own assistant sources" ON assistant_sources;
CREATE POLICY "Businesses can view own assistant sources" ON assistant_sources
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- The text read from a source: one row a page of the website, one row a document. Removed with
-- its source. This is what a look-up on a call searches.
CREATE TABLE IF NOT EXISTS assistant_source_texts (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('stx'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES assistant_sources(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  -- "FAQ page", or the document's file name
  label TEXT NOT NULL,
  url TEXT,
  body TEXT NOT NULL,
  -- of the body, to tell whether a page changed since it was last read
  body_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE assistant_source_texts IS 'T-216: the text read from a business''s website pages and documents. Used only to answer that business''s callers.';

CREATE INDEX IF NOT EXISTS assistant_source_texts_tenant_idx ON assistant_source_texts (tenant_id, source_id, position);

ALTER TABLE assistant_source_texts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_source_texts FROM anon;
REVOKE ALL ON assistant_source_texts FROM authenticated;
GRANT SELECT ON assistant_source_texts TO authenticated;
GRANT ALL ON assistant_source_texts TO service_role;

DROP POLICY IF EXISTS "Businesses can view own assistant source texts" ON assistant_source_texts;
CREATE POLICY "Businesses can view own assistant source texts" ON assistant_source_texts
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------- what she learned ----------
-- A short fact about the business. Only a CONFIRMED fact reaches her instructions, and never one
-- that looks like a price (prices come from the price list).
CREATE TABLE IF NOT EXISTS assistant_facts (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('fct'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  topic TEXT NOT NULL DEFAULT 'other' CHECK (topic IN ('hours', 'areas', 'guarantee', 'payment', 'policy', 'question', 'other')),
  body TEXT NOT NULL,
  -- the sentence as it was first drawn from a source (null for one the business typed). A fact the
  -- business has reworded is still known by it, so reading the source again does not bring the
  -- old wording back as something new.
  drawn_body TEXT,
  -- learned: drawn from a source; business: typed by the business itself
  origin TEXT NOT NULL DEFAULT 'learned' CHECK (origin IN ('learned', 'business')),
  -- [{ "sourceId": "src_…", "label": "Warranty.pdf" }]: every source it was drawn from
  sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_price BOOLEAN NOT NULL DEFAULT false,
  confirmed BOOLEAN NOT NULL DEFAULT false,
  confirmed_at TIMESTAMPTZ,
  -- when the business deleted a fact she had learned. It is kept, unseen and unused, for as long
  -- as its source is: reading the source again must not bring back what the business threw out.
  dismissed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE assistant_facts IS 'T-216: facts about a business for the assistant. Used on a call only once the business has confirmed them, and never when one looks like a price.';

CREATE INDEX IF NOT EXISTS assistant_facts_tenant_idx ON assistant_facts (tenant_id, created_at);

DROP TRIGGER IF EXISTS assistant_facts_updated_at ON assistant_facts;
CREATE TRIGGER assistant_facts_updated_at
  BEFORE UPDATE ON assistant_facts
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE assistant_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_facts FROM anon;
REVOKE ALL ON assistant_facts FROM authenticated;
GRANT SELECT ON assistant_facts TO authenticated;
GRANT ALL ON assistant_facts TO service_role;

DROP POLICY IF EXISTS "Businesses can view own assistant facts" ON assistant_facts;
CREATE POLICY "Businesses can view own assistant facts" ON assistant_facts
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------- a status on each call ----------
-- What the business has made of a call: new, called_back, estimate_sent, booked, done. Null means
-- the business has not set one, and the status is then the call's own: "estimate_sent" when she
-- sent an estimate, "booked" when she booked, otherwise "new". So no call that exists needs
-- changing, and a call can never say something its own record does not.
ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS business_status TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_calls_business_status_check') THEN
    ALTER TABLE assistant_calls ADD CONSTRAINT assistant_calls_business_status_check CHECK (business_status IS NULL OR business_status IN ('new', 'called_back', 'estimate_sent', 'booked', 'done'));
  END IF;
END $$;

COMMENT ON COLUMN assistant_calls.business_status IS 'T-216: the status the business gave the call. Null: the call''s own (estimate sent, booked, or new).';

-- a business reads its own calls column by column (the cost is not for it): the new column is added to what it may read
GRANT SELECT (business_status) ON assistant_calls TO authenticated;
