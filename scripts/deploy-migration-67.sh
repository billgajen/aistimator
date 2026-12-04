#!/usr/bin/env bash
# Push migration 67 (T-229) to production Supabase via the management API, same route as
# deploy-migration-66.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - phone_lines: a business's Murph phone number (Twilio), how calls reach it, its last test. Service role
#     only: no grant to signed-in or public clients. Empty.
#   - assistant_calls_placed_on_check: widened to allow 'phone'. Every existing row already passes it.
# Nothing is renamed, dropped or re-typed; no existing row changes. It refuses to start unless production is at
# 66 or already has 67.
#
# Deploy ORDER: this goes FIRST (the T-229 web app reads phone_lines), then the worker, then the web app.
#
# Run from repo root:  bash scripts/deploy-migration-67.sh
# Rehearse on the LOCAL database through a stand-in:  MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-67.sh
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000067_t229.sql"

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
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'phone_lines') AS phone_table,
  (SELECT pg_get_constraintdef(oid) LIKE '%phone%' FROM pg_constraint WHERE conname = 'assistant_calls_placed_on_check') AS phone_allowed,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
  (SELECT count(*) FROM tenants) AS businesses,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT coalesce(md5(string_agg(id || ':' || status || ':' || placed_on || ':' || billed_seconds, ',' ORDER BY id)), 'none') FROM assistant_calls) AS calls_fingerprint,
  (SELECT count(*) FROM quotes) AS quotes;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(66|67)"'; then
  echo "ERROR: expected latest=00000000000066 (or 67 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000067 t229..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t229"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000067', 't229', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t229"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"

echo "→ Who can touch the new table:"
last="$(query "SELECT
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.phone_lines'::regclass) AS row_security,
  has_table_privilege('anon', 'public.phone_lines', 'SELECT') OR has_table_privilege('authenticated', 'public.phone_lines', 'SELECT') OR has_table_privilege('authenticated', 'public.phone_lines', 'INSERT') OR has_table_privilege('authenticated', 'public.phone_lines', 'UPDATE') AS a_client_can_touch_numbers,
  (SELECT count(*) FROM phone_lines) AS numbers;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: latest 00000000000067; phone_table 1 and phone_allowed true (Before: 0 and false);"
echo "          policies, businesses, calls, calls_fingerprint and quotes EXACTLY as Before;"
echo "          row_security true; a_client_can_touch_numbers false; numbers 0."
echo "If a_client_can_touch_numbers is true, STOP before deploying."
