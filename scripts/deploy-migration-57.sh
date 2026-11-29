#!/usr/bin/env bash
# Push migration 57 (T-219: a proper handover, and the website's demo call) to production Supabase
# via the management API, same route as deploy-migration-56.sh. Token comes from the macOS
# keychain item "Supabase CLI"; it never touches disk.
#
# What it does (see the migration's own header). It only ADDS:
#   - assistant_calls.handover_json, handover_nudge_at and handover_nudged_at (all nullable), with
#     an index over the reminders still to send, readable by the signed-in business like the rest
#     of its own calls;
#   - one more allowed word in assistant_calls.kind ('demo') and one more in
#     assistant_calls.placed_on ('site'): each list is widened, every word allowed before is still
#     allowed.
# Nothing is renamed, dropped or re-typed. No value of any existing row changes.
# It refuses to start unless production is at 56 or already has 57 recorded.
#
# Deploy ORDER: this goes FIRST, before the worker and the web app of T-219. The code that is
# live today keeps working with it in place: it names none of the new columns and writes neither
# of the new words.
#
# The Before and After checks read only things that exist at migration 56 AND at 57: every new
# column is looked up by name in the catalogue, and new values through to_jsonb (the lesson of
# deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-57.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-57.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000057_t219_handover.sql"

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
# a column the migration creates except through the catalogue or to_jsonb.
CHECK="SELECT
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest,
  (SELECT coalesce(string_agg(column_name || ' ' || data_type || ' ' || is_nullable, ', ' ORDER BY column_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND column_name IN ('handover_json', 'handover_nudge_at', 'handover_nudged_at')) AS new_columns,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'assistant_calls_handover_nudge_idx') AS reminder_index,
  (SELECT coalesce(string_agg(conname || ': ' || pg_get_constraintdef(oid), ' | ' ORDER BY conname), 'none') FROM pg_constraint WHERE conrelid = 'public.assistant_calls'::regclass AND contype = 'c' AND conname IN ('assistant_calls_kind_check', 'assistant_calls_placed_on_check')) AS kind_and_place_checks,
  (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.assistant_calls'::regclass AND contype = 'c') AS checks_on_calls,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'authenticated' AND privilege_type = 'SELECT' AND column_name IN ('handover_json', 'handover_nudge_at', 'handover_nudged_at')) AS handover_columns_a_business_may_read,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee IN ('authenticated', 'anon') AND column_name = 'cost_json') AS cost_readable_outside_the_server,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee = 'anon') AS anything_of_a_call_readable_signed_out,
  (SELECT count(*) FROM assistant_calls c WHERE to_jsonb(c) ->> 'handover_json' IS NOT NULL OR to_jsonb(c) ->> 'handover_nudge_at' IS NOT NULL OR to_jsonb(c) ->> 'handover_nudged_at' IS NOT NULL) AS calls_with_a_handover,
  (SELECT count(*) FROM assistant_calls WHERE kind = 'demo' OR placed_on = 'site') AS demo_calls,
  (SELECT coalesce(string_agg(kind || ' ' || n, ', ' ORDER BY kind), 'none') FROM (SELECT kind, count(*) AS n FROM assistant_calls GROUP BY kind) k) AS calls_by_kind,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM assistant_settings) AS settings_rows,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(56|57)"'; then
  echo "ERROR: expected latest=00000000000056 (or 57 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000057 t219_handover..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t219_handover"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000057', 't219_handover', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t219_handover"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000057,"
echo "          new_columns = handover_json jsonb YES, handover_nudge_at timestamp with time zone YES, handover_nudged_at timestamp with time zone YES;"
echo "          reminder_index 1;"
echo "          kind_and_place_checks: kind allows customer, owner_test, call_back_form and demo; placed_on allows estimate, quote_link, widget, portal and site;"
echo "          checks_on_calls unchanged from Before (the two checks were replaced, none added or lost);"
echo "          handover_columns_a_business_may_read 3, cost_readable_outside_the_server 0, anything_of_a_call_readable_signed_out 0;"
echo "          calls_with_a_handover 0 and demo_calls 0 (no existing row was changed);"
echo "          calls_by_kind, calls, settings_rows and tenants unchanged from Before."
