#!/usr/bin/env bash
# Push migration 58 (T-220: a business's own phone number, and "what she did" on a call) to
# production Supabase via the management API, same route as deploy-migration-57.sh. Token comes
# from the macOS keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). It only ADDS two nullable columns:
#   - tenants.business_phone: optional, typed by a business in Settings. NULL for every existing
#     business, which means nothing anywhere mentions a phone, as before;
#   - assistant_calls.timeline_json: what the assistant did on a call (tools, times, cards), for
#     the platform's own admin page. NOT granted to a signed-in business (the column grant on
#     assistant_calls lists columns by name, and this one is not added to it), like cost_json.
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 57 or already has 58 recorded.
#
# Deploy ORDER: this goes FIRST, before the web app of T-220: that code reads both columns by
# name. The code that is live today keeps working with it in place: it names neither.
#
# The Before and After checks read only things that exist at migration 57 AND at 58: each new
# column is looked up by name in the catalogue, and new values through to_jsonb (the lesson of
# deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-58.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-58.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000058_t220_business_phone.sql"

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

# Every line of this check must work BEFORE the migration as well as after it: nothing here names
# a column the migration creates except through the catalogue or to_jsonb.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT coalesce(string_agg(table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable, ', ' ORDER BY table_name, column_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'tenants' AND column_name = 'business_phone') OR (table_name = 'assistant_calls' AND column_name = 'timeline_json'))) AS new_columns,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee IN ('authenticated', 'anon') AND column_name IN ('timeline_json', 'cost_json')) AS call_records_readable_outside_the_server,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'authenticated' AND privilege_type = 'SELECT') AS call_columns_a_business_may_read,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'anon') AS anything_of_a_call_readable_signed_out,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants') AS tenant_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_calls') AS call_columns,
  (SELECT count(*) FROM tenants t WHERE to_jsonb(t) ->> 'business_phone' IS NOT NULL) AS businesses_with_a_phone,
  (SELECT count(*) FROM assistant_calls c WHERE to_jsonb(c) ->> 'timeline_json' IS NOT NULL) AS calls_with_a_timeline,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM bookings) AS bookings,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(57|58)"'; then
  echo "ERROR: expected latest=00000000000057 (or 58 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000058 t220_business_phone..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t220_business_phone"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000058', 't220_business_phone', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t220_business_phone"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000058,"
echo "          new_columns = assistant_calls.timeline_json jsonb YES, tenants.business_phone text YES;"
echo "          call_records_readable_outside_the_server 0 (neither what a call cost us nor what she did);"
echo "          call_columns_a_business_may_read and anything_of_a_call_readable_signed_out unchanged from Before;"
echo "          tenant_columns and call_columns each one more than Before (on a first run);"
echo "          businesses_with_a_phone 0 and calls_with_a_timeline 0 on a first run (no existing row was changed);"
echo "          calls, bookings and tenants unchanged from Before."
