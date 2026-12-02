#!/usr/bin/env bash
# Push migration 64 (T-225) to production Supabase via the management API, same route as
# deploy-migration-63.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches
# disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - data_exports: one row for each copy of its data a business asks for ("Download my data");
#     the business reads its own rows, only the server writes;
#   - five new columns on tenants (closing_at, delete_after, closed_by, closing_state,
#     purge_started_at), empty for every existing business, and a trigger so that only the server
#     can set them: an account that is being closed;
#   - account_deletions: the record that an account was deleted (its id and dates, nothing personal);
#   - four functions, for the server only: close an account, keep it again, and the two that delete
#     a closed account's rows once its date has passed (they check that in the database).
# Nothing is renamed, dropped or re-typed. No value of any existing column of any row changes.
# It refuses to start unless production is at 63 or already has 64 recorded.
#
# Deploy ORDER: this goes FIRST. The web app and the worker of T-224 read and write none of it, so
# they run unchanged against it. Then the worker, then the web app. The web app of T-225 NEEDS it
# (its Settings page reads tenants.closing_at; "Download my data" writes data_exports).
#
# The Before and After checks read only things that exist before the migration AND after it: every
# new object is looked up by name in the catalogue (the lesson of deploy-migration-44.sh). What can
# only be read once it exists is read in a last step of its own.
#
# Run from repo root:  bash scripts/deploy-migration-64.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-64.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000064_t225.sql"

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
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('data_exports', 'account_deletions')) AS new_tables,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name IN ('closing_at', 'delete_after', 'closed_by', 'closing_state', 'purge_started_at')) AS new_tenant_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants') AS tenant_columns,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.tenants'::regclass AND tgname = 'tenants_closing_guard' AND NOT tgisinternal) AS closing_guard,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.tenants'::regclass AND NOT tgisinternal) AS tenant_triggers,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('account_closure_begin', 'account_closure_undo', 'account_purge_claim', 'account_purge_step')) AS closing_functions,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public') AS functions,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
  (SELECT count(*) FROM tenants) AS businesses,
  (SELECT coalesce(md5(string_agg(id || ':' || coalesce(name, '') || ':' || coalesce(slug, ''), ',' ORDER BY id)), 'none') FROM tenants) AS businesses_fingerprint,
  (SELECT count(*) FROM tenant_sites WHERE is_active) AS sites_taking_requests,
  (SELECT count(*) FROM subscriptions) AS subscriptions,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM services) AS services;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(63|64)"'; then
  echo "ERROR: expected latest=00000000000063 (or 64 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000064 t225..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t225"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000064', 't225', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t225"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000064;"
echo "          new_tables 2 (Before: 0); new_tenant_columns 5 (Before: 0) and tenant_columns five more than Before;"
echo "          closing_guard 1 (Before: 0) and tenant_triggers one more than Before;"
echo "          closing_functions 4 (Before: 0) and functions five more than Before (the four and the trigger's own);"
echo "          policies one more than Before (a business reads its own data copies);"
echo "          businesses, businesses_fingerprint, sites_taking_requests, subscriptions, quotes and services EXACTLY as Before"
echo "          (the fingerprint is every business's id, name and address: no business was changed)."

# What can only be read now that it exists.
echo "→ The new columns, tables and functions:"
last="$(query "SELECT
  (SELECT count(*) FROM tenants WHERE closing_at IS NOT NULL OR delete_after IS NOT NULL OR closed_by IS NOT NULL OR closing_state IS NOT NULL OR purge_started_at IS NOT NULL) AS businesses_marked_as_closing,
  (SELECT count(*) FROM data_exports) AS data_copies,
  (SELECT count(*) FROM account_deletions) AS accounts_deleted,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.data_exports'::regclass) AS data_copies_row_security,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.account_deletions'::regclass) AS deletions_row_security,
  has_table_privilege('anon', 'public.data_exports', 'SELECT') OR has_table_privilege('anon', 'public.account_deletions', 'SELECT') OR has_table_privilege('authenticated', 'public.account_deletions', 'SELECT')
    OR has_table_privilege('authenticated', 'public.data_exports', 'INSERT') OR has_table_privilege('authenticated', 'public.data_exports', 'UPDATE') OR has_table_privilege('authenticated', 'public.data_exports', 'DELETE') AS a_client_can_read_or_write_what_it_must_not,
  has_function_privilege('anon', 'public.account_closure_begin(text, text, integer, jsonb)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.account_closure_begin(text, text, integer, jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.account_closure_undo(text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.account_closure_undo(text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.account_purge_claim(text, text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.account_purge_claim(text, text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.account_purge_step(text, integer)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.account_purge_step(text, integer)', 'EXECUTE') AS a_client_can_close_or_delete_an_account,
  has_function_privilege('service_role', 'public.account_purge_step(text, integer)', 'EXECUTE') AS the_server_can;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: businesses_marked_as_closing 0, data_copies 0 and accounts_deleted 0 on a first run;"
echo "          data_copies_row_security true; deletions_row_security true;"
echo "          a_client_can_read_or_write_what_it_must_not false; a_client_can_close_or_delete_an_account false; the_server_can true."
echo "If either of the two \"a_client_can\" answers is true, STOP before deploying the web app and report it:"
echo "a signed-in account could then close or delete a business, or read what is not its own."
