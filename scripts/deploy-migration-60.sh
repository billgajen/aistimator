#!/usr/bin/env bash
# Push migration 60 (T-221, part two of two) to production Supabase via the management API, same
# route as deploy-migration-59.sh. Token comes from the macOS keychain item "Supabase CLI"; it never
# touches disk.
#
# What it does (see the migration's own header). TIGHTENING ONLY:
#   - a trigger on quotes refuses a change to a quote's system columns (its business, status, link,
#     PDF, test mark, the customer's acceptance, the approval) from anything but the server;
#   - a signed-in account can no longer add or delete a quote through the database API, and a
#     signed-out one has no rights on quotes at all;
#   - bookings: read only for a signed-in account; calendar_settings: read only, and never the
#     feed's secret. Every write goes through the server.
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 59 or already has 60 recorded.
#
# Deploy ORDER: this goes LAST, AFTER the web app of T-221 is live. The web app before T-221 wrote a
# quote's status and link with the signed-in user's own client and read calendar_settings that way:
# with this in place it could not approve or resend a quote or draw Home. TO GO BACK to that web
# app, undo this first (the three lines at the top of the migration file).
#
# The Before and After checks read only things that exist before the migration AND after it: every
# new object is looked up by name in the catalogue (the lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-60.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-60.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000060_t221_server_only_writes.sql"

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
# an object the migration creates except through the catalogue.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT coalesce(string_agg(pg_get_triggerdef(t.oid), ' | '), 'none') FROM pg_trigger t WHERE t.tgrelid = 'public.quotes'::regclass AND t.tgname = 'quotes_system_guard') AS quotes_guard,
  (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = 'public.quotes'::regclass AND NOT t.tgisinternal) AS triggers_on_quotes,
  (SELECT coalesce(string_agg(privilege_type, ',' ORDER BY privilege_type), 'none') FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'quotes' AND grantee = 'authenticated') AS quotes_signed_in,
  (SELECT coalesce(string_agg(privilege_type, ',' ORDER BY privilege_type), 'none') FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'quotes' AND grantee = 'anon') AS quotes_signed_out,
  (SELECT coalesce(string_agg(privilege_type, ',' ORDER BY privilege_type), 'none') FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'bookings' AND grantee = 'authenticated') AS bookings_signed_in,
  (SELECT coalesce(string_agg(privilege_type, ',' ORDER BY privilege_type), 'none') FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'calendar_settings' AND grantee = 'authenticated') AS calendar_settings_whole_table_signed_in,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'calendar_settings' AND grantee = 'authenticated' AND privilege_type <> 'SELECT') AS calendar_columns_writable_signed_in,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'calendar_settings' AND grantee IN ('authenticated', 'anon') AND column_name = 'feed_secret_hash') AS feed_secret_rights_outside_the_server,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'calendar_settings' AND grantee = 'authenticated' AND privilege_type = 'SELECT') AS calendar_columns_readable_signed_in,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'calendar_settings') AS calendar_columns,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM bookings) AS bookings,
  (SELECT count(*) FROM calendar_settings) AS calendar_settings,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(59|60)"'; then
  echo "ERROR: expected latest=00000000000059 (or 60 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000060 t221_server_only_writes..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t221_server_only_writes"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000060', 't221_server_only_writes', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t221_server_only_writes"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000060;"
echo "          quotes_guard: BEFORE UPDATE ON public.quotes ... quotes_system_guard() (Before: none); triggers_on_quotes one more than Before;"
echo "          quotes_signed_in = SELECT,UPDATE (Before: DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE); quotes_signed_out = none;"
echo "          bookings_signed_in = SELECT (Before: INSERT,SELECT,UPDATE);"
echo "          calendar_settings_whole_table_signed_in = none (Before: INSERT,SELECT,UPDATE);"
echo "          calendar_columns_writable_signed_in 0; feed_secret_rights_outside_the_server 0;"
echo "          calendar_columns_readable_signed_in = calendar_columns minus 1;"
echo "          quotes, bookings, calendar_settings and tenants unchanged from Before."
