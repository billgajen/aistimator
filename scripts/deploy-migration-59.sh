#!/usr/bin/env bash
# Push migration 59 (T-221, part one of two: security fixes from the 30 Nov review) to production
# Supabase via the management API, same route as deploy-migration-58.sh. Token comes from the macOS
# keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). ADDITIVE, plus tightenings the code live today
# never trips over:
#   - assistant_calls.state_json (NOT NULL, default {}), not readable by a signed-in business;
#   - six server-only functions: one call's start in one step, a call's counts and state, the
#     counters used when Upstash is off, and the list of uploads never linked to a request;
#   - the table abuse_counters (server only);
#   - get_current_tenant_id gets a search_path; tenant_slug_taken becomes the server's alone;
#   - tenants.slug_changed_at is guarded as the slug already was (the trigger is made again for
#     both columns);
#   - every UPDATE rule says its WITH CHECK (Postgres already applied USING to the new row).
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 58 or already has 59 recorded.
#
# Deploy ORDER: this goes FIRST, before the worker and the web app of T-221. The code that is live
# today keeps working with it in place. Migration 60 goes AFTER the web app (see its script).
#
# The Before and After checks read only things that exist before the migration AND after it: every
# new object is looked up by name in the catalogue (the lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-59.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-59.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000059_t221_security.sql"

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
  (SELECT coalesce(string_agg(column_name || ' ' || data_type || ' ' || is_nullable, ', '), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND column_name = 'state_json') AS state_column,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee IN ('authenticated', 'anon') AND column_name IN ('state_json', 'cost_json')) AS state_or_cost_readable_outside_the_server,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('assistant_call_start', 'assistant_call_claim', 'assistant_call_release', 'assistant_call_keep', 'abuse_counter_add', 'stale_unlinked_uploads')) AS new_functions,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('assistant_call_start', 'assistant_call_claim', 'assistant_call_release', 'assistant_call_keep', 'abuse_counter_add', 'stale_unlinked_uploads', 'tenant_slug_taken') AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))) AS server_functions_a_client_can_call,
  (SELECT coalesce(string_agg(array_to_string(p.proconfig, ','), ' | '), 'none') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_current_tenant_id') AS tenant_id_function_settings,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'abuse_counters') AS counters_table,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'abuse_counters' AND grantee IN ('anon', 'authenticated')) AS counters_grants_outside_the_server,
  (SELECT coalesce(string_agg(pg_get_triggerdef(t.oid), ' | '), 'none') FROM pg_trigger t WHERE t.tgrelid = 'public.tenants'::regclass AND t.tgname = 'tenants_slug_guard') AS slug_guard,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND cmd IN ('UPDATE', 'ALL') AND with_check IS NULL AND qual IS NOT NULL) AS update_rules_without_a_check,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS rules,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM assets) AS files,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(58|59)"'; then
  echo "ERROR: expected latest=00000000000058 (or 59 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000059 t221_security..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t221_security"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000059', 't221_security', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t221_security"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000059;"
echo "          state_column = state_json jsonb NO; state_or_cost_readable_outside_the_server 0;"
echo "          new_functions 6; server_functions_a_client_can_call 0 (Before: 1, tenant_slug_taken);"
echo "          tenant_id_function_settings = search_path=public (Before: none);"
echo "          counters_table 1; counters_grants_outside_the_server 0;"
echo "          slug_guard: BEFORE UPDATE OF slug, slug_changed_at (Before: OF slug alone);"
echo "          update_rules_without_a_check 0; rules unchanged from Before;"
echo "          calls, quotes, files and tenants unchanged from Before."
