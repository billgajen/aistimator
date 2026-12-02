#!/usr/bin/env bash
# T-225 (E5): put a backup made by scripts/backup-database.sh into a NEW, EMPTY Supabase project.
#
# NEVER production: it refuses the production project's id. It is for a new project after a loss, or
# for a scratch project to prove that a backup can be restored (done once on 2 Dec 2026: every one of
# 55 tables came back with production's row count, with 44 functions, 105 policies and 43 triggers).
#
# What it does, as Supabase's own guide says, in ONE transaction (so a failure leaves the project empty):
#   roles.sql, schema.sql, then data.sql with triggers off; then the one trigger of ours that sits on
#   Supabase's auth.users table (`on_auth_user_verified`: without it a new sign-up gets no business),
#   which a schema backup of "public" does not carry.
# Three empty tables that only Supabase itself may write (storage.buckets_vectors, vector_indexes,
# buckets_analytics) are left out of the data: a restore stops on them otherwise.
#
# After it: set the new project's keys in Vercel and the worker (DEPLOY.md, "Restoring"), and the
# auth settings (site URL, redirect addresses, email templates) by hand: they are not in a backup.
#
# It needs psql (version 17) and the new project's SESSION pooler connection string
# (dashboard > Connect > Session pooler), with its database password, in RESTORE_DB_URL:
#   RESTORE_DB_URL='postgresql://postgres.<ref>:<password>@<host>:5432/postgres' bash scripts/restore-database.sh <backup folder>
set -euo pipefail

PRODUCTION_REF="ygsuzeveesgrafgpkrev"
DIR="${1:?Give the backup folder (the one with roles.sql, schema.sql, platform.sql, data.sql)}"
: "${RESTORE_DB_URL:?Set RESTORE_DB_URL to the session pooler connection string of the NEW project}"

case "$RESTORE_DB_URL" in
  *"$PRODUCTION_REF"*) echo "REFUSED: that is the production project. A backup is never restored over production by this script." >&2; exit 1 ;;
esac
for f in roles schema platform data; do
  [ -s "$DIR/$f.sql" ] || { echo "ERROR: $DIR/$f.sql is missing or empty" >&2; exit 1; }
done
command -v psql >/dev/null 2>&1 || { echo "ERROR: psql is not on the PATH" >&2; exit 1; }

existing="$(psql "$RESTORE_DB_URL" -Atc "select count(*) from pg_tables where schemaname = 'public'")"
[ "$existing" = "0" ] || { echo "REFUSED: that project already has $existing tables of its own. Restore only into a new, empty project." >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
umask 077
# the data without the three empty tables only Supabase itself may write
awk '
  /^COPY "storage"\."(buckets_vectors|vector_indexes|buckets_analytics)" / { skip = 1 }
  skip { if ($0 == "\\.") skip = 0; next }
  { print }
' "$DIR/data.sql" > "$WORK/data.sql"
# our own triggers on Supabase's auth tables (they call functions of schema "public")
grep -E '^CREATE (OR REPLACE )?TRIGGER .* ON "auth"\."[a-z_]+" .*EXECUTE FUNCTION "public"\.' "$DIR/platform.sql" > "$WORK/auth-triggers.sql" || true

psql "$RESTORE_DB_URL" --single-transaction -v ON_ERROR_STOP=1 \
  -f "$DIR/roles.sql" -f "$DIR/schema.sql" \
  -c 'SET session_replication_role = replica' -f "$WORK/data.sql" \
  -c 'SET session_replication_role = DEFAULT' -f "$WORK/auth-triggers.sql" >/dev/null

echo "Restored. Rows now there:"
psql "$RESTORE_DB_URL" -Atc "select 'businesses ' || count(*) from public.tenants union all select 'quotes ' || count(*) from public.quotes union all select 'sign-in users ' || count(*) from auth.users"
echo "Our triggers on auth tables: $(wc -l < "$WORK/auth-triggers.sql" | tr -d ' ') re-created."
