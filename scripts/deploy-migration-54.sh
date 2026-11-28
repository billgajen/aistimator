#!/usr/bin/env bash
# Push migration 54 (T-215, the assistant's speaking pace) to production Supabase via the
# management API, same route as deploy-migration-53.sh. Token comes from the macOS keychain item
# "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). It only ADDS:
#   - assistant_settings.speaking_pace: one column, 'normal' for every row that exists and every
#     new one, held to 'normal' or 'slower' by a check.
# Nothing is renamed, dropped or re-typed. No other value of any row changes.
# It refuses to start unless production is at 53 or already has 54 recorded.
#
# Deploy ORDER: this goes FIRST, before the web app of T-215. The code that is live today keeps
# working with it in place: it never names the column. The T-215 web app writes it only when a
# business chooses a pace.
#
# The Before and After checks read only things that exist at migration 53 AND at 54: the new
# column is looked up by name in the catalogue, and its values through to_jsonb (the lesson of
# deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-54.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-54.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000054_t215_assistant_pace.sql"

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
# the column the migration creates except through the catalogue or to_jsonb.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT coalesce(string_agg(column_name || ' ' || data_type || ' ' || is_nullable || ' default ' || coalesce(column_default, 'none'), '; '), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_settings' AND column_name = 'speaking_pace') AS new_column,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'assistant_settings_speaking_pace_check') AS pace_check,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_settings') AS settings_columns,
  (SELECT count(*) FROM assistant_settings) AS settings_rows,
  (SELECT count(*) FROM assistant_settings s WHERE coalesce(to_jsonb(s) ->> 'speaking_pace', 'normal') <> 'normal') AS rows_not_normal,
  (SELECT count(*) FROM assistant_settings WHERE enabled) AS businesses_with_her_on,
  (SELECT coalesce(string_agg(prices_mode || ':' || n, ', ' ORDER BY prices_mode), 'none') FROM (SELECT prices_mode, count(*) AS n FROM assistant_settings GROUP BY prices_mode) p) AS prices_modes,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'assistant_settings') AS settings_policies,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'assistant_settings' AND grantee = 'authenticated' AND privilege_type <> 'SELECT') AS writable_by_a_business,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'assistant_settings' AND grantee = 'anon') AS open_to_signed_out,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(53|54)"'; then
  echo "ERROR: expected latest=00000000000053 (or 54 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000054 t215_assistant_pace..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t215_assistant_pace"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000054', 't215_assistant_pace', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t215_assistant_pace"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000054,"
echo "          new_column = speaking_pace text NO default 'normal'::text, pace_check 1,"
echo "          settings_columns one more than Before, rows_not_normal 0,"
echo "          settings_rows, businesses_with_her_on, prices_modes, settings_policies (1), writable_by_a_business (0),"
echo "          open_to_signed_out (0), calls and tenants unchanged from Before."
