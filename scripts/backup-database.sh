#!/usr/bin/env bash
# T-225 (E5): a copy of the production database, taken by hand. READ ONLY on production.
#
# WHY THIS EXISTS: production is on Supabase's Free plan, which keeps NO backups (checked 2 Dec 2026:
# the project's backup list is empty and point-in-time recovery is off). Until the plan is Pro
# (daily backups kept 7 days, restored from the dashboard), THIS is the only backup there is.
#
# What it writes, into a new dated folder under the folder you name (default ~/qolumns-backups):
#   roles.sql      the database roles
#   schema.sql     tables, functions, policies, triggers of the app (schema "public")
#   platform.sql   the definitions in Supabase's own "auth" and "storage" schemas (needed for the
#                  one trigger of ours that sits on auth.users: see restore-database.sh)
#   data.sql       every row: the app's tables, the sign-in users, the file records
# The folder holds customers' personal data. Keep it somewhere private and encrypted, never in the
# repository, and delete old copies you do not need.
#
# NOT in it: the files themselves (photos, PDFs, logos). They are in Cloudflare R2 and have no backup
# of their own (DEPLOY.md, "Backups").
#
# It needs the Supabase CLI, signed in (`supabase login`), and Docker running (the CLI runs pg_dump
# in a container). No database password: the CLI asks Supabase for a short-lived login.
#
#   bash scripts/backup-database.sh [folder]
set -euo pipefail

PROJECT_REF="ygsuzeveesgrafgpkrev"
OUT_ROOT="${1:-$HOME/qolumns-backups}"
STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
OUT="$OUT_ROOT/$STAMP"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

SUPABASE="${SUPABASE_CLI:-supabase}"
command -v "$SUPABASE" >/dev/null 2>&1 || { echo "ERROR: the Supabase CLI is not on the PATH (or set SUPABASE_CLI to it)" >&2; exit 1; }

umask 077
mkdir -p "$OUT"
# a scratch working folder linked to production, so the repository's own link is never changed
"$SUPABASE" init --workdir "$WORK" </dev/null >/dev/null 2>&1 || true
"$SUPABASE" link --project-ref "$PROJECT_REF" --workdir "$WORK" </dev/null >/dev/null

"$SUPABASE" db dump --linked --workdir "$WORK" --role-only -f "$OUT/roles.sql" </dev/null >/dev/null
"$SUPABASE" db dump --linked --workdir "$WORK" -f "$OUT/schema.sql" </dev/null >/dev/null
"$SUPABASE" db dump --linked --workdir "$WORK" --schema auth,storage -f "$OUT/platform.sql" </dev/null >/dev/null
"$SUPABASE" db dump --linked --workdir "$WORK" --data-only --use-copy -f "$OUT/data.sql" </dev/null >/dev/null

for f in roles schema platform data; do
  [ -s "$OUT/$f.sql" ] || { echo "ERROR: $f.sql is empty: the backup is not complete" >&2; exit 1; }
done
echo "Backup written to $OUT"
echo "  tables with rows in data.sql: $(grep -c '^COPY ' "$OUT/data.sql")"
echo "Keep this folder private: it holds customers' personal data."
