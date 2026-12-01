#!/usr/bin/env bash
# Push migration 62 (T-223) to production Supabase via the management API, same route as
# deploy-migration-61.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches
# disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - measurement_examples.source may also be 'business': the signed-in business's own confirmation
#     of a measured quantity, the only kind calibration learns from now (with 'amendment'). The
#     check on that column is replaced by a wider one; no row is changed;
#   - tenants.signup_heard_from: the answer to the sign-up page's optional "How did you hear about
#     us?", nullable, with a trigger so that only the server can write it (as signup_source has).
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 61 or already has 62 recorded.
#
# Deploy ORDER: this goes FIRST. The web app and the worker of T-222 write only values the wider
# check still allows and read none of the new column, so they run unchanged against it. Then the
# worker, then the web app.
#
# The Before and After checks read only things that exist before the migration AND after it: every
# new object is looked up by name in the catalogue (the lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-62.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-62.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000062_t223.sql"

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
  (SELECT coalesce(string_agg(pg_get_constraintdef(c.oid), ' | ' ORDER BY c.conname), 'none') FROM pg_constraint c WHERE c.conrelid = 'public.measurement_examples'::regclass AND c.contype = 'c') AS example_source_checks,
  (SELECT count(*) FROM pg_constraint c WHERE c.conrelid = 'public.measurement_examples'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) NOT LIKE '%business%') AS checks_that_refuse_business,
  (SELECT count(*) FROM measurement_examples) AS examples,
  (SELECT count(*) FROM measurement_examples WHERE source IN ('business', 'amendment')) AS examples_learned_from,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'signup_heard_from') AS heard_from_column,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.tenants'::regclass AND tgname = 'tenants_signup_heard_guard' AND NOT tgisinternal) AS heard_from_guard,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.tenants'::regclass AND NOT tgisinternal) AS tenant_triggers,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants') AS tenant_columns,
  (SELECT count(*) FROM tenants) AS tenants,
  (SELECT count(*) FROM tenants WHERE signup_source IS NOT NULL) AS tenants_with_a_source,
  (SELECT count(*) FROM services) AS services,
  (SELECT count(*) FROM services WHERE active) AS services_active;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(61|62)"'; then
  echo "ERROR: expected latest=00000000000061 (or 62 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000062 t223..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t223"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000062', 't223', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t223"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000062;"
echo "          example_source_checks: ONE check, and it lists 'business'; checks_that_refuse_business 0 (Before: 1);"
echo "          examples unchanged from Before; examples_learned_from as Before (0 unless a business has confirmed on site);"
echo "          heard_from_column 1 (Before: 0); heard_from_guard 1 (Before: 0); tenant_triggers one more than Before;"
echo "          tenant_columns one more than Before; tenants, tenants_with_a_source, services and services_active unchanged."
echo "If checks_that_refuse_business is NOT 0, STOP: an older check under another name still refuses the new value,"
echo "and the business's on-site confirmations would not be recorded. Nothing else is affected. Report it."
