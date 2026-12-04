#!/usr/bin/env bash
# Push migration 66 (T-228) to production Supabase via the management API, same route as
# deploy-migration-65.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - calendar_google: a business's Google Calendar connection (tokens encrypted by the web app) and its
#     busy-times cache. Service role only: no grant to signed-in or public clients. Empty.
#   - bookings: six nullable columns (google_event_id, google_calendar_id, google_flag, google_flag_at,
#     google_synced_at, google_synced_change) and a check on google_flag. Every existing row keeps NULLs.
# Nothing is renamed, dropped or re-typed; no existing row changes. It refuses to start unless production is at
# 65 or already has 66.
#
# Deploy ORDER: this goes FIRST (the T-228 web app reads bookings.google_flag), then the worker, then the web app.
#
# Run from repo root:  bash scripts/deploy-migration-66.sh
# Rehearse on the LOCAL database through a stand-in:  MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-66.sh
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000066_t228.sql"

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
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'calendar_google') AS google_table,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name LIKE 'google_%') AS booking_google_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookings') AS booking_columns,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
  (SELECT count(*) FROM tenants) AS businesses,
  (SELECT count(*) FROM bookings) AS bookings,
  (SELECT coalesce(md5(string_agg(id || ':' || status || ':' || window_start::text || ':' || change_count, ',' ORDER BY id)), 'none') FROM bookings) AS bookings_fingerprint,
  (SELECT count(*) FROM quotes) AS quotes;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(65|66)"'; then
  echo "ERROR: expected latest=00000000000065 (or 66 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000066 t228..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t228"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000066', 't228', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t228"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"

echo "→ Who can touch the new table:"
last="$(query "SELECT
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.calendar_google'::regclass) AS row_security,
  has_table_privilege('anon', 'public.calendar_google', 'SELECT') OR has_table_privilege('authenticated', 'public.calendar_google', 'SELECT') OR has_table_privilege('authenticated', 'public.calendar_google', 'INSERT') OR has_table_privilege('authenticated', 'public.calendar_google', 'UPDATE') AS a_client_can_touch_tokens,
  (SELECT count(*) FROM calendar_google) AS connections;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: latest 00000000000066; google_table 1 and booking_google_columns 6 (Before: 0 and 0);"
echo "          booking_columns six more than Before; policies, businesses, bookings, bookings_fingerprint and quotes"
echo "          EXACTLY as Before; row_security true; a_client_can_touch_tokens false; connections 0."
echo "If a_client_can_touch_tokens is true, STOP before deploying."
