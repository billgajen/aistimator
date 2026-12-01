#!/usr/bin/env bash
# Push migration 61 (T-222) to production Supabase via the management API, same route as
# deploy-migration-60.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches
# disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - a new table, setup_jobs: one row a piece of AI setup work (a description compiled into prices,
#     a website or a document read, a draft made or changed). Written by the server only; a signed-in
#     business may read its own rows, and never the run's own figures (stats_json); a signed-out
#     caller has no rights on it;
#   - services.pricing_source_json: what a business told us about a service's prices, kept with it;
#   - services.create_key: the name of the request that created a service, unique for a business,
#     so the same request again never makes a second service.
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 60 or already has 61 recorded.
#
# Deploy ORDER: this goes FIRST. The web app and the worker of T-221 read and write none of it, so
# they run unchanged against it. Then the worker, then the web app.
#
# The Before and After checks read only things that exist before the migration AND after it: every
# new object is looked up by name in the catalogue (the lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-61.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-61.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000061_t222_setup_jobs.sql"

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
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'setup_jobs') AS setup_jobs_table,
  (SELECT coalesce(bool_or(c.relrowsecurity), false) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'setup_jobs') AS setup_jobs_row_security,
  (SELECT coalesce(string_agg(policyname || ' (' || cmd || ')', ' | '), 'none') FROM pg_policies WHERE schemaname = 'public' AND tablename = 'setup_jobs') AS setup_jobs_policies,
  (SELECT coalesce(string_agg(privilege_type, ',' ORDER BY privilege_type), 'none') FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'setup_jobs' AND grantee = 'authenticated') AS setup_jobs_whole_table_signed_in,
  (SELECT coalesce(string_agg(privilege_type, ',' ORDER BY privilege_type), 'none') FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'setup_jobs' AND grantee = 'anon') AS setup_jobs_signed_out,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'setup_jobs' AND grantee = 'authenticated' AND privilege_type = 'SELECT') AS setup_jobs_columns_readable_signed_in,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'setup_jobs' AND grantee = 'authenticated' AND privilege_type <> 'SELECT') AS setup_jobs_columns_writable_signed_in,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'setup_jobs' AND grantee IN ('authenticated', 'anon') AND column_name = 'stats_json') AS run_figures_rights_outside_the_server,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'setup_jobs') AS setup_jobs_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'services' AND column_name IN ('pricing_source_json', 'create_key')) AS new_service_columns,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'services_create_key_idx') AS create_key_index,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'services') AS service_columns,
  (SELECT count(*) FROM services) AS services,
  (SELECT count(*) FROM services WHERE active) AS services_active,
  (SELECT count(*) FROM service_pricing_rules) AS pricing_rules,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(60|61)"'; then
  echo "ERROR: expected latest=00000000000060 (or 61 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000061 t222_setup_jobs..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t222_setup_jobs"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000061', 't222_setup_jobs', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t222_setup_jobs"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000061;"
echo "          setup_jobs_table 1 (Before: 0); setup_jobs_row_security true; one policy, for SELECT;"
echo "          setup_jobs_whole_table_signed_in = none; setup_jobs_signed_out = none;"
echo "          setup_jobs_columns_readable_signed_in = setup_jobs_columns minus 1 (the run's figures);"
echo "          setup_jobs_columns_writable_signed_in 0; run_figures_rights_outside_the_server 0;"
echo "          new_service_columns 2 (Before: 0); create_key_index 1 (Before: 0); service_columns two more than Before;"
echo "          services, services_active, pricing_rules and tenants unchanged from Before."
