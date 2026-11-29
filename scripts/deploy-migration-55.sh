#!/usr/bin/env bash
# Push migration 55 (T-216: the assistant's guided setup, what she knows, a status on each call) to
# production Supabase via the management API, same route as deploy-migration-54.sh. Token comes
# from the macOS keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). It only ADDS:
#   - tenants.website_url (nullable);
#   - assistant_settings: setup_json, setup_done_at, notes_text, knowledge_told_at (all nullable);
#   - three tables: assistant_sources, assistant_source_texts, assistant_facts, each with row
#     level security, readable by a business for its own rows only, written only by the server;
#   - assistant_calls.business_status (nullable, held to five words by a check), and the right
#     for a signed-in business to read that one column.
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 54 or already has 55 recorded.
#
# Deploy ORDER: this goes FIRST, before the web app of T-216. The code that is live today keeps
# working with it in place: it names none of the new columns or tables. A business that has her
# switched on today stays on (the new code treats "on, with no setup recorded" as set up).
#
# The Before and After checks read only things that exist at migration 54 AND at 55: every new
# table and column is looked up by name in the catalogue, and new values through to_jsonb (the
# lesson of deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-55.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-55.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000055_t216_assistant_knowledge.sql"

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
# a table or a column the migration creates except through the catalogue or to_jsonb.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT coalesce(string_agg(table_name, ', ' ORDER BY table_name), 'none') FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('assistant_sources', 'assistant_source_texts', 'assistant_facts')) AS new_tables,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('assistant_sources', 'assistant_source_texts', 'assistant_facts') AND c.relrowsecurity) AS new_tables_with_row_security,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('assistant_sources', 'assistant_source_texts', 'assistant_facts')) AS new_table_policies,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name IN ('assistant_sources', 'assistant_source_texts', 'assistant_facts') AND grantee = 'authenticated' AND privilege_type <> 'SELECT') AS new_tables_writable_by_a_business,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name IN ('assistant_sources', 'assistant_source_texts', 'assistant_facts') AND grantee = 'anon') AS new_tables_open_to_signed_out,
  (SELECT coalesce(string_agg(column_name, ', ' ORDER BY column_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_settings' AND column_name IN ('setup_json', 'setup_done_at', 'notes_text', 'knowledge_told_at')) AS new_settings_columns,
  (SELECT coalesce(string_agg(table_name || '.' || column_name || ' ' || is_nullable, ', ' ORDER BY table_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'tenants' AND column_name = 'website_url') OR (table_name = 'assistant_calls' AND column_name = 'business_status'))) AS other_new_columns,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'assistant_calls_business_status_check') AS status_check,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'authenticated' AND privilege_type = 'SELECT' AND column_name = 'business_status') AS status_readable_by_a_business,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'authenticated' AND privilege_type = 'SELECT' AND column_name = 'cost_json') AS cost_readable_by_a_business,
  (SELECT count(*) FROM assistant_calls c WHERE to_jsonb(c) ->> 'business_status' IS NOT NULL) AS calls_with_a_status_set,
  (SELECT count(*) FROM assistant_settings s WHERE to_jsonb(s) ->> 'setup_done_at' IS NOT NULL OR to_jsonb(s) ->> 'notes_text' IS NOT NULL) AS settings_rows_touched,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_settings') AS settings_columns,
  (SELECT count(*) FROM assistant_settings) AS settings_rows,
  (SELECT count(*) FROM assistant_settings WHERE enabled) AS businesses_with_her_on,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM assistant_answers) AS answers,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(54|55)"'; then
  echo "ERROR: expected latest=00000000000054 (or 55 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000055 t216_assistant_knowledge..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t216_assistant_knowledge"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000055', 't216_assistant_knowledge', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t216_assistant_knowledge"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000055,"
echo "          new_tables = assistant_facts, assistant_source_texts, assistant_sources;"
echo "          new_tables_with_row_security 3, new_table_policies 3,"
echo "          new_tables_writable_by_a_business 0, new_tables_open_to_signed_out 0;"
echo "          new_settings_columns = knowledge_told_at, notes_text, setup_done_at, setup_json;"
echo "          other_new_columns = assistant_calls.business_status YES, tenants.website_url YES;"
echo "          status_check 1, status_readable_by_a_business 1, cost_readable_by_a_business 0;"
echo "          calls_with_a_status_set 0 and settings_rows_touched 0 (no existing row was changed);"
echo "          settings_columns four more than Before;"
echo "          settings_rows, businesses_with_her_on, calls, answers and tenants unchanged from Before."
