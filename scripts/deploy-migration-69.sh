#!/usr/bin/env bash
# Push migration 69 (T-231) to production Supabase via the management API, same route as
# deploy-migration-68.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY: one new table, phone_registrations (a UK
# business's registration for its Murph number), service role only. No existing table changes.
# It refuses to start unless production is at 68 or already has 69.
#
# Deploy ORDER: this goes FIRST (the T-231 web app reads the new table), then the web app. No worker change.
#
# Run from repo root:  bash scripts/deploy-migration-69.sh
# Rehearse on the LOCAL database through a stand-in:  MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-69.sh
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000069_t231.sql"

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

# Every line works before the migration as well as after it: new objects only through the catalogue.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'phone_registrations') AS new_table,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
  (SELECT count(*) FROM tenants) AS businesses,
  (SELECT count(*) FROM phone_lines) AS numbers,
  (SELECT coalesce(md5(string_agg(tenant_id || ':' || number || ':' || status || ':' || mode, ',' ORDER BY tenant_id)), 'none') FROM phone_lines) AS numbers_fingerprint,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM quotes) AS quotes;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(68|69)"'; then
  echo "ERROR: expected latest=00000000000068 (or 69 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000069 t231..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t231"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000069', 't231', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t231"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"

echo "→ The new table:"
last="$(query "SELECT
  (SELECT count(*) FROM phone_registrations) AS registrations,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.phone_registrations'::regclass) AS row_security,
  has_table_privilege('anon', 'public.phone_registrations', 'SELECT') OR has_table_privilege('authenticated', 'public.phone_registrations', 'SELECT') OR has_table_privilege('authenticated', 'public.phone_registrations', 'INSERT') AS a_client_can_touch_registrations;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: latest 00000000000069; new_table 1 (Before: 0);"
echo "          policies, businesses, numbers, numbers_fingerprint, calls and quotes EXACTLY as Before;"
echo "          registrations 0; row_security true; a_client_can_touch_registrations false."
echo "If a_client_can_touch_registrations is true, STOP before deploying."
