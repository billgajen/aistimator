#!/usr/bin/env bash
# Push migration 53 (T-214, the assistant) to production Supabase via the management API, same
# route as deploy-migration-52.sh. Token comes from the macOS keychain item "Supabase CLI"; it
# never touches disk.
#
# What it does (see the migration's own header). It only ADDS (there is no staging environment
# before launch):
#   - services.typical_job_json and tenants.based_in: two nullable columns, empty for every row;
#   - assistant_settings (how a business has set her up; she is OFF in a new row),
#     assistant_calls (one row a call; no audio) and assistant_answers ("Questions for you"),
#     all empty. A business may READ its own rows and nothing else; only the server writes.
#     What a call cost us (assistant_calls.cost_json, engine, model) is not readable by a
#     business at all.
# Nothing is renamed, dropped or re-typed, and NO existing row is changed.
# It refuses to start unless production is at 52 or already has 53 recorded.
#
# Deploy ORDER: this goes FIRST, before the web app of T-214. The code that is live today keeps
# working with it in place: it reads and writes nothing the migration adds. The T-214 web app
# reads the new tables only for a business named in ASSISTANT_OPEN, which stays unset.
#
# The Before and After checks read only things that exist at migration 52 AND at 53: the new
# ones are looked up by name in the catalogue (the lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-53.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-53.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000053_t214_assistant.sql"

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
# table or column that the migration creates except through the catalogue.
TABLES="'assistant_settings', 'assistant_calls', 'assistant_answers'"
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT coalesce(string_agg(table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable, '; ' ORDER BY table_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'services' AND column_name = 'typical_job_json') OR (table_name = 'tenants' AND column_name = 'based_in'))) AS new_columns,
  (SELECT coalesce(string_agg(c.relname || (CASE WHEN c.relrowsecurity THEN ' (row security on)' ELSE ' (ROW SECURITY OFF)' END), '; ' ORDER BY c.relname), 'none') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname IN (${TABLES})) AS assistant_tables,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN (${TABLES})) AS assistant_policies,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN (${TABLES}) AND cmd <> 'SELECT') AS policies_that_write,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name IN (${TABLES}) AND grantee = 'anon') AS open_to_signed_out,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name IN (${TABLES}) AND grantee = 'authenticated' AND privilege_type <> 'SELECT') AS writable_by_a_business,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'authenticated' AND column_name IN ('cost_json', 'engine', 'model')) AS cost_readable_by_a_business,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'authenticated' AND privilege_type = 'SELECT') AS call_columns_a_business_reads,
  (SELECT count(*) FROM tenants) AS tenants,
  (SELECT count(*) FROM services) AS services,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM bookings) AS bookings;"

# After only: it names the new tables and columns, so it is never run before.
FILLED="SELECT
  (SELECT count(*) FROM assistant_settings) AS businesses_with_settings,
  (SELECT count(*) FROM assistant_settings WHERE enabled) AS businesses_with_her_on,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM assistant_answers) AS questions,
  (SELECT count(*) FROM services WHERE typical_job_json IS NOT NULL) AS services_with_a_typical_job,
  (SELECT count(*) FROM tenants WHERE based_in IS NOT NULL) AS businesses_with_based_in;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(52|53)"'; then
  echo "ERROR: expected latest=00000000000052 (or 53 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000053 t214_assistant..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t214_assistant"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000053', 't214_assistant', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t214_assistant"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
filled="$(query "$FILLED")"
echo "  ${filled}"
fail_on_error "$filled" "filled-check"
echo "Expected: latest 00000000000053,"
echo "          new_columns = services.typical_job_json jsonb YES; tenants.based_in text YES,"
echo "          assistant_tables = assistant_answers (row security on); assistant_calls (row security on); assistant_settings (row security on),"
echo "          assistant_policies 3, policies_that_write 0, open_to_signed_out 0, writable_by_a_business 0,"
echo "          cost_readable_by_a_business 0, call_columns_a_business_reads 22;"
echo "          tenants, services, quotes and bookings unchanged from Before."
echo "          All six of the last line are 0 on a first run (ASSISTANT_OPEN is unset)."
