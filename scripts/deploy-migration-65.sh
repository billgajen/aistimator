#!/usr/bin/env bash
# Push migration 65 (T-226) to production Supabase via the management API, same route as
# deploy-migration-64.sh. Token comes from the macOS keychain item "Supabase CLI"; it never touches
# disk.
#
# What it does (see the migration's own header). ADDITIVE ONLY:
#   - tenants.country (every existing business gets its market's own country: GB or US) and
#     tenants.billing_currency (USD for a business Stripe already knows; else GBP for the GB market,
#     USD for the US market), with a guard so only the server can change what a business pays in;
#   - handle_new_user() replaced by the same function that also reads the country and currency the
#     sign-up form sends (missing or malformed: the defaults as before);
#   - the service area by distance: five nullable columns on tenants (empty for everyone);
#   - assistant_settings.estimate_calls (off for everyone: "Let customers call Murph from their estimate");
#   - tenants.marketing_consent / marketing_consent_at (empty) with a server-only guard;
#   - email_suppressions: addresses that bounced or complained (server only).
# Nothing is renamed, dropped or re-typed. Of existing rows only country and billing_currency are
# filled in. It refuses to start unless production is at 64 or already has 65.
#
# Deploy ORDER: this goes FIRST. The web app and worker of T-225 read none of it. Then the worker,
# then the web app. The web app and worker of T-226 NEED it (they select tenants.country).
#
# Run from repo root:  bash scripts/deploy-migration-65.sh
#
# To rehearse without touching production (a stand-in that runs each query on the LOCAL database):
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-65.sh
set -euo pipefail


PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000065_t226.sql"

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


# Every line of this check works BEFORE the migration as well as after it: new objects only through the catalogue.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name IN ('country', 'billing_currency', 'service_area_base', 'service_area_base_lat', 'service_area_base_lng', 'service_area_radius', 'service_area_radius_unit', 'marketing_consent', 'marketing_consent_at')) AS new_tenant_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants') AS tenant_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_settings' AND column_name = 'estimate_calls') AS estimate_calls_column,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'email_suppressions') AS suppressions_table,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.tenants'::regclass AND NOT tgisinternal) AS tenant_triggers,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
  (SELECT count(*) FROM tenants) AS businesses,
  (SELECT count(*) FROM tenants WHERE region = 'GB') AS gb_market,
  (SELECT coalesce(md5(string_agg(id || ':' || coalesce(name, '') || ':' || coalesce(slug, '') || ':' || coalesce(region, '') || ':' || coalesce(currency, ''), ',' ORDER BY id)), 'none') FROM tenants) AS businesses_fingerprint,
  (SELECT count(*) FROM tenant_sites WHERE is_active) AS sites_taking_requests,
  (SELECT count(*) FROM subscriptions) AS subscriptions,
  (SELECT count(DISTINCT tenant_id) FROM subscriptions WHERE stripe_customer_id IS NOT NULL) AS businesses_stripe_knows,
  (SELECT count(*) FROM assistant_settings) AS assistant_rows,
  (SELECT count(*) FROM quotes) AS quotes,
  (SELECT count(*) FROM services) AS services;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(64|65)"'; then
  echo "ERROR: expected latest=00000000000064 (or 65 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000065 t226..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t226"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000065', 't226', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t226"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000065;"
echo "          new_tenant_columns 9 (Before: 0) and tenant_columns nine more than Before;"
echo "          estimate_calls_column 1 and suppressions_table 1 (Before: 0 and 0);"
echo "          tenant_triggers two more than Before (the plan-currency and cookie-choice guards);"
echo "          businesses, gb_market, businesses_fingerprint, sites_taking_requests, subscriptions, assistant_rows, quotes and"
echo "          services EXACTLY as Before (the fingerprint is every business's id, name, address, market and currency)."

echo "→ The new columns:"
last="$(query "SELECT
  (SELECT count(*) FROM tenants WHERE country IS NULL) AS businesses_without_country,
  (SELECT count(*) FROM tenants WHERE country = 'GB') AS in_gb,
  (SELECT count(*) FROM tenants WHERE (country = 'GB' AND region <> 'GB') OR (country = 'US' AND region <> 'US')) AS country_not_its_market,
  (SELECT count(*) FROM tenants WHERE billing_currency = 'GBP') AS pay_in_pounds,
  (SELECT count(*) FROM tenants t WHERE billing_currency = 'GBP' AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.tenant_id = t.id AND s.stripe_customer_id IS NOT NULL)) AS stripe_customers_moved_to_pounds,
  (SELECT count(*) FROM assistant_settings WHERE estimate_calls) AS estimate_calls_on,
  (SELECT count(*) FROM tenants WHERE marketing_consent IS NOT NULL OR service_area_radius IS NOT NULL) AS new_values_set,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.email_suppressions'::regclass) AS suppressions_row_security,
  has_table_privilege('anon', 'public.email_suppressions', 'SELECT') OR has_table_privilege('authenticated', 'public.email_suppressions', 'SELECT') OR has_table_privilege('authenticated', 'public.email_suppressions', 'INSERT') OR has_table_privilege('authenticated', 'public.email_suppressions', 'UPDATE') OR has_table_privilege('authenticated', 'public.email_suppressions', 'DELETE') AS a_client_can_touch_suppressions,
  position('country' in pg_get_functiondef('public.handle_new_user()'::regprocedure)) > 0 AS signup_reads_country;")"
echo "  ${last}"
fail_on_error "$last" "last-check"
echo "Expected: businesses_without_country 0; in_gb = gb_market; country_not_its_market 0;"
echo "          pay_in_pounds = the GB-market businesses Stripe does not know; stripe_customers_moved_to_pounds 0;"
echo "          estimate_calls_on 0; new_values_set 0; suppressions_row_security true; a_client_can_touch_suppressions false;"
echo "          signup_reads_country true."
echo "If stripe_customers_moved_to_pounds is not 0 or a_client_can_touch_suppressions is true, STOP before deploying."
