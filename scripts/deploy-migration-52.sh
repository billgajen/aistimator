#!/usr/bin/env bash
# Push migration 52 (T-213, the calendar) to production Supabase via the management API, same
# route as deploy-migration-51.sh. Token comes from the macOS keychain item "Supabase CLI"; it
# never touches disk.
#
# What it does (see the migration's own header). It only ADDS (AD-104: there is no staging
# environment before launch):
#   - the btree_gist extension (in the extensions schema), which the no-overlap rule needs;
#   - services.time_needed and quotes.time_needed: two nullable columns, empty for every row;
#   - calendar_settings (a business's availability) and bookings (booked and blocked time), both
#     empty, each readable and writable only by its own business;
#   - bookings_no_overlap: two booked rows of one business can never overlap;
#   - calendar_book, calendar_move, calendar_cancel and calendar_in_the_way, for the server only.
# Nothing is renamed, dropped or re-typed, and NO existing row is changed.
# It refuses to start unless production is at 51 or already has 52 recorded.
#
# Deploy ORDER: this goes FIRST, before the web app of T-213. The code that is live today keeps
# working with it in place: it reads and writes nothing the migration adds. The T-213 web app
# reads the new tables only for a business named in CALENDAR_OPEN, which stays unset.
#
# The Before and After checks read only things that exist at migration 51 AND at 52: the new
# ones are looked up by name in the catalogue (the lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-52.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-52.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000052_t213_calendar.sql"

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

# Every line of this check must work BEFORE the migration as well as after it: nothing here names a
# table, column or function that the migration creates except through the catalogue.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT count(*) FROM pg_extension WHERE extname = 'btree_gist') AS btree_gist,
  (SELECT coalesce(string_agg(table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable, '; ' ORDER BY table_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'time_needed' AND table_name IN ('services', 'quotes')) AS time_needed_columns,
  (SELECT coalesce(string_agg(c.relname || (CASE WHEN c.relrowsecurity THEN ' (row security on)' ELSE ' (ROW SECURITY OFF)' END), '; ' ORDER BY c.relname), 'none') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname IN ('bookings', 'calendar_settings')) AS calendar_tables,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('bookings', 'calendar_settings')) AS calendar_policies,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name IN ('bookings', 'calendar_settings') AND grantee = 'anon') AS open_to_signed_out,
  (SELECT coalesce(string_agg(conname, '; ' ORDER BY conname), 'none') FROM pg_constraint WHERE conname IN ('bookings_no_overlap', 'bookings_times_in_order')) AS booking_rules,
  (SELECT coalesce(string_agg(p.proname, '; ' ORDER BY p.proname), 'none') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('calendar_book', 'calendar_move', 'calendar_cancel', 'calendar_in_the_way')) AS calendar_functions,
  (SELECT count(*) FROM information_schema.routine_privileges WHERE routine_schema = 'public' AND routine_name IN ('calendar_book', 'calendar_move', 'calendar_cancel', 'calendar_in_the_way') AND grantee IN ('anon', 'authenticated', 'PUBLIC')) AS calendar_functions_open_to_users,
  (SELECT count(*) FROM information_schema.routine_privileges WHERE routine_schema = 'public' AND routine_name IN ('calendar_book', 'calendar_move', 'calendar_cancel', 'calendar_in_the_way') AND grantee = 'service_role' AND privilege_type = 'EXECUTE') AS calendar_functions_for_server,
  (SELECT count(*) FROM tenants) AS tenants,
  (SELECT count(*) FROM services) AS services,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM quotes WHERE status = 'accepted') AS accepted_quotes;"

# After only: it names the new tables and columns, so it is never run before.
FILLED="SELECT
  (SELECT count(*) FROM calendar_settings) AS businesses_with_availability,
  (SELECT count(*) FROM bookings) AS bookings,
  (SELECT count(*) FROM services WHERE time_needed IS NOT NULL) AS services_with_a_time,
  (SELECT count(*) FROM quotes WHERE time_needed IS NOT NULL) AS quotes_with_a_time;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(51|52)"'; then
  echo "ERROR: expected latest=00000000000051 (or 52 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000052 t213_calendar..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t213_calendar"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000052', 't213_calendar', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t213_calendar"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
filled="$(query "$FILLED")"
echo "  ${filled}"
fail_on_error "$filled" "filled-check"
echo "Expected: latest 00000000000052, btree_gist 1,"
echo "          time_needed_columns = quotes.time_needed text YES; services.time_needed text YES,"
echo "          calendar_tables = bookings (row security on); calendar_settings (row security on),"
echo "          calendar_policies 6, open_to_signed_out 0,"
echo "          booking_rules = bookings_no_overlap; bookings_times_in_order,"
echo "          calendar_functions = calendar_book; calendar_cancel; calendar_in_the_way; calendar_move,"
echo "          calendar_functions_open_to_users 0, calendar_functions_for_server 4;"
echo "          tenants, services, quotes and accepted_quotes unchanged from Before."
echo "          All four of the last line are 0 on a first run (CALENDAR_OPEN is unset)."
