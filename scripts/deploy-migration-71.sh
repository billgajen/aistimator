#!/usr/bin/env bash
# Push migration 71 (T-238) to production Supabase via the management API, same route as
# deploy-migration-70.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY: one new table, partner_clicks (a partner link's code,
# the page's path, the time), and one function, partner_clicks_since, both server only (row security on, no grant to
# anon or authenticated). No existing table or row is changed. It refuses to start unless production is at 70 or already has 71.
#
# Deploy ORDER: this goes FIRST (the T-238 web app writes the new table), then the web app. No worker change.
#
# Run from repo root:  bash scripts/deploy-migration-71.sh
# Rehearse on the LOCAL database through a stand-in:  MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-71.sh
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000071_t238.sql"

if [ -n "${MIGRATION_TEST_API:-}" ]; then
  case "$MIGRATION_TEST_API" in
    http://127.0.0.1:*|http://localhost:*) ;;
    *) echo "ERROR: MIGRATION_TEST_API must be an address on this machine" >&2; exit 1 ;;
  esac
  API="$MIGRATION_TEST_API"
  TOKEN="local-test"
  echo "TEST RUN against ${API} (a local stand-in). Production is not touched."
else
  API="https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query"
  TOKEN="$(security find-generic-password -s 'Supabase CLI' -w)"
  if [ -z "$TOKEN" ]; then
    echo "ERROR: could not read 'Supabase CLI' token from keychain" >&2
    exit 1
  fi
fi

query() {
  jq -n --arg q "$1" '{query: $q}' | curl -sS -X POST "$API" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Content-Type: application/json" \
    --data-binary @-
}

fail_on_error() {
  local response="$1" label="$2"
  if echo "$response" | grep -qi '"message"\|error'; then
    echo "  API says: $response" >&2
    echo "FAILED on ${label}; nothing from this step was kept (single transaction)." >&2
    exit 1
  fi
}

# Every line works before the migration as well as after it: the new table only through the catalogue.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'partner_clicks') AS new_table,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public') AS tables,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
  (SELECT count(*) FROM tenants) AS businesses,
  (SELECT count(*) FROM quotes) AS quotes;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(70|71)"'; then
  echo "ERROR: expected latest=00000000000070 (or 71 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000071 t238..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t238"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000071', 't238', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t238"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"

echo "→ The new table:"
last="$(query "SELECT
  (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'partner_clicks') AS columns,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.partner_clicks'::regclass) AS row_security,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'partner_clicks' AND grantee IN ('anon', 'authenticated')) AS public_grants,
  (SELECT has_function_privilege('anon', 'public.partner_clicks_since(timestamptz)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.partner_clicks_since(timestamptz)', 'EXECUTE')) AS public_can_call,
  (SELECT partner_clicks_since(now() - interval '1 day')->'clicks') AS clicks,
  (SELECT count(*) FROM partner_clicks) AS rows;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: latest 00000000000071; new_table 1 (Before: 0); tables one more than Before;"
echo "          policies, businesses and quotes EXACTLY as Before;"
echo "          columns id,code,landing_page,clicked_at; row_security true; public_grants 0; public_can_call false;"
echo "          clicks []; rows 0."
