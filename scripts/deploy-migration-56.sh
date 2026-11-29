#!/usr/bin/env bash
# Push migration 56 (T-217: a visit booked without an estimate, the start screen's count, and what
# became of two emails) to production Supabase via the management API, same route as
# deploy-migration-55.sh. Token comes from the macOS keychain item "Supabase CLI"; it never
# touches disk.
#
# What it does (see the migration's own header). It only ADDS:
#   - calendar_settings.visits_bookable (true) and visit_minutes (60, held to 30, 45 or 60);
#   - one more allowed word in bookings.source ('customer') and one more in
#     widget_analytics.event ('start_choice'): each list is widened, every word allowed before
#     is still allowed;
#   - assistant_calls.notes_email_json and assistant_settings.knowledge_email_json (nullable).
# Nothing is renamed, dropped or re-typed. No value of any existing row changes (the two new
# calendar columns take their defaults).
# It refuses to start unless production is at 55 or already has 56 recorded.
#
# Deploy ORDER: this goes FIRST, before the worker and the web app of T-217. The code that is
# live today keeps working with it in place: it names none of the new columns and writes none
# of the new words.
#
# The Before and After checks read only things that exist at migration 55 AND at 56: every new
# column is looked up by name in the catalogue, and new values through to_jsonb (the lesson of
# deploy-migration-44.sh).
#
# Run from repo root:  bash scripts/deploy-migration-56.sh
#
# To try the script itself without touching production, point it at a stand-in for the
# management API that runs each query on a LOCAL copy of the database:
#   MIGRATION_TEST_API=http://127.0.0.1:8795/query bash scripts/deploy-migration-56.sh
# With that set it never reads the keychain and never talks to Supabase.
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
FILE="supabase/migrations/00000000000056_t217_start_screen.sql"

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
  (SELECT coalesce(string_agg(table_name || '.' || column_name || ' ' || is_nullable || coalesce(' default ' || column_default, ''), ', ' ORDER BY table_name, column_name), 'none') FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'calendar_settings' AND column_name IN ('visits_bookable', 'visit_minutes')) OR (table_name = 'assistant_calls' AND column_name = 'notes_email_json') OR (table_name = 'assistant_settings' AND column_name = 'knowledge_email_json'))) AS new_columns,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'calendar_settings_visit_minutes_check') AS visit_minutes_check,
  (SELECT coalesce(string_agg(conname || ': ' || pg_get_constraintdef(oid), ' | ' ORDER BY conname), 'none') FROM pg_constraint WHERE conrelid = 'public.bookings'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%source%') AS booking_source_checks,
  (SELECT coalesce(string_agg(conname || ': ' || pg_get_constraintdef(oid), ' | ' ORDER BY conname), 'none') FROM pg_constraint WHERE conrelid = 'public.widget_analytics'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%event%') AS analytics_event_checks,
  (SELECT count(*) FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'assistant_calls' AND grantee IN ('authenticated', 'anon') AND column_name = 'notes_email_json') AS email_outcome_readable_outside_the_server,
  (SELECT count(*) FROM calendar_settings c WHERE coalesce(to_jsonb(c) ->> 'visits_bookable', 'true') <> 'true' OR coalesce(to_jsonb(c) ->> 'visit_minutes', '60') <> '60') AS calendar_rows_not_at_the_defaults,
  (SELECT count(*) FROM assistant_calls c WHERE to_jsonb(c) ->> 'notes_email_json' IS NOT NULL) AS calls_with_an_email_outcome,
  (SELECT count(*) FROM assistant_settings s WHERE to_jsonb(s) ->> 'knowledge_email_json' IS NOT NULL) AS settings_with_an_email_outcome,
  (SELECT count(*) FROM bookings b WHERE to_jsonb(b) ->> 'source' = 'customer') AS bookings_made_by_a_customer,
  (SELECT count(*) FROM widget_analytics w WHERE to_jsonb(w) ->> 'event' = 'start_choice') AS start_choices_counted,
  (SELECT count(*) FROM calendar_settings) AS calendar_rows,
  (SELECT count(*) FROM bookings) AS bookings,
  (SELECT count(*) FROM widget_analytics) AS analytics_rows,
  (SELECT count(*) FROM assistant_settings) AS settings_rows,
  (SELECT count(*) FROM assistant_calls) AS calls,
  (SELECT count(*) FROM tenants) AS tenants;"

echo "→ Checking migration history..."
state="$(query "SELECT (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest;")"
echo "  ${state}"
fail_on_error "$state" "pre-check"
if ! echo "$state" | grep -qE '"latest":"000000000000(55|56)"'; then
  echo "ERROR: expected latest=00000000000055 (or 56 already). Stop and check by hand." >&2
  exit 1
fi

echo "→ Before:"
before="$(query "$CHECK")"
echo "  ${before}"
fail_on_error "$before" "before-check"

echo "→ Applying 00000000000056 t217_start_screen..."
response="$(jq -Rs '{query: .}' "$FILE" | curl -sS -X POST "$API" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary @-)"
fail_on_error "$response" "t217_start_screen"
response="$(query "INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
  VALUES ('00000000000056', 't217_start_screen', ARRAY['-- applied via management API $(date +%Y-%m-%d)'])
  ON CONFLICT (version) DO NOTHING;")"
fail_on_error "$response" "recording t217_start_screen"
echo "  OK"

echo "→ After:"
after="$(query "$CHECK")"
echo "  ${after}"
fail_on_error "$after" "post-check"
echo "Expected: latest 00000000000056,"
echo "          new_columns = assistant_calls.notes_email_json YES, assistant_settings.knowledge_email_json YES,"
echo "                        calendar_settings.visit_minutes NO default 60, calendar_settings.visits_bookable NO default true;"
echo "          visit_minutes_check 1;"
echo "          booking_source_checks: ONE check, allowing estimate, assistant, business and customer;"
echo "          analytics_event_checks: ONE check, allowing widget_opened, widget_completed, widget_abandoned and start_choice;"
echo "          email_outcome_readable_outside_the_server 0;"
echo "          calendar_rows_not_at_the_defaults 0, calls_with_an_email_outcome 0, settings_with_an_email_outcome 0,"
echo "          bookings_made_by_a_customer 0 and start_choices_counted 0 (no existing row was changed);"
echo "          calendar_rows, bookings, analytics_rows, settings_rows, calls and tenants unchanged from Before."
