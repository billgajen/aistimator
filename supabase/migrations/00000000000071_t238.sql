-- T-238: clicks on partners' outreach links (?p=<code> on a page of the marketing site), for the partners pipeline.
-- Additive only.
--
-- 1. partner_clicks: one row per click, written by the web app (POST /api/marketing/partner-click, sent by the
--    visitor's browser after the page has loaded, never by the page's own request, which mail scanners make): the
--    code, the page's path, the time. Nothing about the visitor: no address, no browser, no cookie. Server only: no
--    signed-in or public client can read or write it.
-- 2. partner_clicks_since(since): what GET /api/partner-clicks answers: every code with a click at or after `since`
--    (and before now), with its first and last click and its count of all time, and now() as `until`. Service role only.
--
-- TO GO BACK:
--   DROP FUNCTION IF EXISTS partner_clicks_since(timestamptz);
--   DROP TABLE IF EXISTS partner_clicks;

CREATE TABLE IF NOT EXISTS partner_clicks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- 4 to 6 of a-h j k m n p-z 2-9 (no i, l, o, 0, 1)
  code TEXT NOT NULL CHECK (code ~ '^[a-hjkmnp-z2-9]{4,6}$'),
  -- the path alone, never the query
  landing_page TEXT NOT NULL CHECK (char_length(landing_page) BETWEEN 1 AND 200 AND landing_page LIKE '/%' AND position('?' IN landing_page) = 0),
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE partner_clicks IS 'T-238: a click on a partner''s outreach link: the code, the page''s path, the time (UTC). Nothing about the visitor. Service role only.';

CREATE INDEX IF NOT EXISTS partner_clicks_clicked_at_idx ON partner_clicks (clicked_at);
CREATE INDEX IF NOT EXISTS partner_clicks_code_idx ON partner_clicks (code, clicked_at);

ALTER TABLE partner_clicks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON partner_clicks FROM anon;
REVOKE ALL ON partner_clicks FROM authenticated;
GRANT ALL ON partner_clicks TO service_role;

CREATE OR REPLACE FUNCTION partner_clicks_since(p_since TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'until', now(),
    'clicks', coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'first_clicked_at', c.first_at, 'last_clicked_at', c.last_at, 'count', c.n) ORDER BY c.code), '[]'::jsonb)
  )
  FROM (
    SELECT code, min(clicked_at) AS first_at, max(clicked_at) AS last_at, count(*) AS n
    FROM partner_clicks
    WHERE code IN (SELECT DISTINCT code FROM partner_clicks WHERE clicked_at >= p_since AND clicked_at < now())
    GROUP BY code
  ) c;
$$;

REVOKE ALL ON FUNCTION partner_clicks_since(TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_clicks_since(TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION partner_clicks_since(TIMESTAMPTZ) FROM authenticated;
GRANT EXECUTE ON FUNCTION partner_clicks_since(TIMESTAMPTZ) TO service_role;
