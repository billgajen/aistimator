-- T-222: service setup can never fail silently.
--
-- ADDITIVE ONLY. One new table and two new columns, each with a default that leaves every existing
-- row as it is. Nothing is renamed, dropped or re-typed. The web app and the worker of T-221 run
-- unchanged against this (they read and write none of it), so it goes first.
--
-- 1. setup_jobs: the AI work of setting a service up (a description compiled into prices, a
--    website or a document read for services, a draft made or changed) no longer runs inside a web
--    request. A route writes a row here and hands it to the worker's queue; the worker writes the
--    result or a plain error; the page reads the row's state. One row a press of a button
--    (request_key), so a retried request never makes a second job. Rows are deleted after 7 days
--    by the daily job (/api/cron/lifecycle).
-- 2. services.pricing_source_json: the business's own words. What it typed about its prices (or
--    the website or document they came from), kept with the service and shown on its pricing page
--    as "What you told us". On 30 Nov 2026 a business typed its prices, the pricing step timed
--    out, and the text was held nowhere.
-- 3. services.create_key: a page's own name for one "create this service", so setup's last step
--    tried twice (a reload, a retry after a network failure) never makes the same service twice.
--
-- TO GO BACK: the web app and worker before T-222 ignore all three. To remove them:
--   DROP TABLE IF EXISTS setup_jobs;
--   DROP INDEX IF EXISTS services_create_key_idx;
--   ALTER TABLE services DROP COLUMN IF EXISTS pricing_source_json, DROP COLUMN IF EXISTS create_key;

-- ---------------------------------------------------------------------------------------------
-- 1. setup jobs
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS setup_jobs (
  id TEXT PRIMARY KEY DEFAULT generate_prefixed_id('sjob'),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by UUID,
  kind TEXT NOT NULL CHECK (kind IN ('compile', 'site_services', 'document_services', 'document_pricing', 'draft', 'refine')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'working', 'done', 'failed')),
  -- the page's own name for the press of a button that made this job: the same one again is the same job
  request_key TEXT NOT NULL,
  -- where the job belongs on the page that asked for it, so a reload finds it again
  slot TEXT,
  -- what the business sent: its own words about its own prices and services. Deleted with the row.
  input_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB,
  -- a code and a plain sentence. Never a model's words, an error's text or a stack.
  error_code TEXT,
  error_message TEXT,
  -- how the run went: times and counts only (the platform's own figures)
  stats_json JSONB,
  attempts INTEGER NOT NULL DEFAULT 0,
  -- set when the page has used the result or put it aside: such a job is not offered again after a reload
  seen_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, request_key)
);

COMMENT ON TABLE setup_jobs IS 'T-222: one row a piece of AI setup work (compile, read a site or a document, draft, refine). Written by the server only; a business reads its own. Deleted after 7 days.';

CREATE INDEX IF NOT EXISTS setup_jobs_slot_idx ON setup_jobs (tenant_id, slot, created_at DESC) WHERE slot IS NOT NULL;
CREATE INDEX IF NOT EXISTS setup_jobs_created_idx ON setup_jobs (created_at);

DROP TRIGGER IF EXISTS setup_jobs_updated_at ON setup_jobs;
CREATE TRIGGER setup_jobs_updated_at
  BEFORE UPDATE ON setup_jobs
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE setup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON setup_jobs FROM anon;
REVOKE ALL ON setup_jobs FROM authenticated;
-- a business reads its own jobs; only the server writes one. The run's own figures are not for a
-- business: the column is left out of what a signed-in account may select.
GRANT SELECT (id, tenant_id, created_by, kind, status, request_key, slot, input_json, result_json, error_code, error_message, attempts, seen_at, started_at, finished_at, created_at, updated_at) ON setup_jobs TO authenticated;
GRANT ALL ON setup_jobs TO service_role;

DROP POLICY IF EXISTS "Businesses can view own setup jobs" ON setup_jobs;
CREATE POLICY "Businesses can view own setup jobs" ON setup_jobs
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM user_profiles WHERE id = auth.uid()));

-- ---------------------------------------------------------------------------------------------
-- 2. and 3. a service keeps the words its prices came from, and the name of the press that made it
-- ---------------------------------------------------------------------------------------------
ALTER TABLE services ADD COLUMN IF NOT EXISTS pricing_source_json JSONB;
ALTER TABLE services ADD COLUMN IF NOT EXISTS create_key TEXT;

COMMENT ON COLUMN services.pricing_source_json IS 'T-222: what the business told us about this service''s prices (typed text, or the website or document they were read from), shown as "What you told us" and run again from there.';
COMMENT ON COLUMN services.create_key IS 'T-222: the page''s own name for the request that created this service; the same request again returns this service instead of making a second.';

CREATE UNIQUE INDEX IF NOT EXISTS services_create_key_idx ON services (tenant_id, create_key) WHERE create_key IS NOT NULL;
