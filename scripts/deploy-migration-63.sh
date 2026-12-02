#!/usr/bin/env bash
# Push migration 63 (T-224) to production Supabase via the management API, same route as
# deploy-migration-62.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches
# disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - quotes.vision_stage_json: what the photo-reading stage of a quote being priced produced, kept
#     between deliveries of its job so the photos are never read twice; a trigger so that only the
#     server can write it;
#   - services.typical_price_json: Murph's typical price for a service, worked out when its pricing
#     is saved instead of at the start of every call. Empty for every service until it is first
#     worked out (by a save, a call or the daily job);
#   - quotes.updated_at: when a quote last changed. Every existing quote gets the latest of its own
#     event times (never "now"), new and changed rows are stamped by a trigger, and it is indexed
#     with the business, so the dashboard asks one cheap question instead of five;
#   - three more indexes (a customer's earlier requests, a business's active services, finished
#     calls by last change) and three read-only functions that count quotes in the database for
#     the Analytics page and the admin's list of businesses. Only the server may call them.
# Nothing is renamed, dropped or re-typed. No value of any existing column of any row changes.
# It refuses to start unless production is at 62 or already has 63 recorded.
#
# Deploy ORDER: this goes FIRST. The web app and the worker of T-223 read and write none of it, so
# they run unchanged against it. Then the worker, then the web app. The web app of T-224 NEEDS it:
# without it the dashboard's pulse and the Analytics page answer an error.
#
# The Before and After checks read only things that exist before the migration AND after it: every
# new object is looked up by name in the catalogue (the lesson of deploy-migration-44.sh). What can
# only be read once it exists is read in a last step of its own.
#
# Run from repo root:  bash scripts/deploy-migration-63.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-63.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000063_t224.sql"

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
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name IN ('vision_stage_json', 'updated_at')) AS new_quote_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes') AS quote_columns,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname IN ('quotes_vision_stage_guard', 'quotes_touch_updated_at') AND NOT tgisinternal) AS new_quote_triggers,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND NOT tgisinternal) AS quote_triggers,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'quotes_system_guard' AND NOT tgisinternal) AS system_guard,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'services' AND column_name = 'typical_price_json') AS typical_price_column,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('idx_quotes_tenant_updated_at', 'idx_quote_requests_tenant_customer_email', 'idx_services_tenant_active', 'assistant_calls_ended_updated_idx')) AS new_indexes,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_quote_feedback_status') AS pending_feedback_index,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('quote_analytics_counts', 'quote_counts_for_tenants', 'quote_status_counts')) AS count_functions,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM quotes WHERE sent_at IS NOT NULL) AS quotes_sent,
  (SELECT coalesce(md5(string_agg(id || ':' || status || ':' || coalesce(sent_at::text, '') || ':' || coalesce(viewed_at::text, '') || ':' || coalesce(accepted_at::text, ''), ',' ORDER BY id)), 'none') FROM quotes) AS quotes_fingerprint,
  (SELECT count(*) FROM services) AS services,
  (SELECT count(*) FROM services WHERE active) AS services_active;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(62|63)"'; then
  echo "ERROR: expected latest=00000000000062 (or 63 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000063 t224..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t224"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000063', 't224', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t224"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000063;"
echo "          new_quote_columns 2 (Before: 0) and quote_columns two more than Before;"
echo "          new_quote_triggers 2 (Before: 0), quote_triggers two more than Before, system_guard 1 as Before;"
echo "          typical_price_column 1 (Before: 0); new_indexes 4 (Before: 0); pending_feedback_index 1 as Before;"
echo "          count_functions 3 (Before: 0);"
echo "          quotes, quotes_sent, quotes_fingerprint, services and services_active EXACTLY as Before"
echo "          (the fingerprint is every quote's id, status and its sent, opened and accepted times: no quote was changed)."

# What can only be read now that it exists.
echo "→ The new column and the new functions:"
last="$(query "SELECT
  (SELECT count(*) FROM quotes WHERE updated_at IS NULL) AS quotes_without_a_time,
  (SELECT count(*) FROM quotes WHERE updated_at > now() - interval '10 minutes' AND created_at < now() - interval '1 hour' AND coalesce(sent_at, viewed_at, accepted_at, declined_at, last_amended_at, approved_at, created_at) < now() - interval '1 hour') AS old_quotes_that_look_changed_now,
  (SELECT count(*) FROM quotes WHERE updated_at < created_at) AS times_before_the_quote_was_made,
  (SELECT count(*) FROM quotes WHERE vision_stage_json IS NOT NULL) AS quotes_with_a_kept_photo_stage,
  (SELECT count(*) FROM services WHERE typical_price_json IS NOT NULL) AS services_with_a_typical_price,
  has_function_privilege('anon', 'public.quote_analytics_counts(text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.quote_analytics_counts(text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.quote_counts_for_tenants(text[])', 'EXECUTE') OR has_function_privilege('authenticated', 'public.quote_counts_for_tenants(text[])', 'EXECUTE')
    OR has_function_privilege('anon', 'public.quote_status_counts(text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.quote_status_counts(text)', 'EXECUTE') AS a_client_can_call_a_count_function,
  has_function_privilege('service_role', 'public.quote_analytics_counts(text)', 'EXECUTE') AS the_server_can;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: quotes_without_a_time 0; old_quotes_that_look_changed_now 0 (on a first run; a quote really changed"
echo "          in the last ten minutes is not counted); times_before_the_quote_was_made 0;"
echo "          quotes_with_a_kept_photo_stage 0 and services_with_a_typical_price 0 on a first run;"
echo "          a_client_can_call_a_count_function false; the_server_can true."
echo "If a_client_can_call_a_count_function is true, STOP before deploying the web app and report it:"
echo "a signed-in account could count another business's quotes."
