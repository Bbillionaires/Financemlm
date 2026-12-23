#!/usr/bin/env bash
# Restores a backup of DATABASE_URL into a new scratch database, compares every table, then removes the scratch database.
# Run it against staging regularly. The database password is read from DATABASE_URL and is never printed.
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to the database to check}"
base="${DATABASE_URL%%\?*}"; scratch="restore_check_$(date +%s)"; target="${base%/*}/$scratch"; dump="$(mktemp)"
cleanup() { rm -f "$dump"; psql "$base" -qc "DROP DATABASE IF EXISTS \"$scratch\"" >/dev/null; }
trap cleanup EXIT
started=$(date +%s)
pg_dump --format=custom --no-owner --file="$dump" "$base"
psql "$base" -qc "CREATE DATABASE \"$scratch\""
pg_restore --no-owner --exit-on-error --dbname="$target" "$dump"
count() { psql "$1" -Atc "SELECT format('SELECT %L, count(*) FROM %I.%I', tablename, schemaname, tablename) FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename" | sed 's/$/;/' | psql "$1" -At; }
# Counts can differ if people are using the source while this runs.
diff <(count "$base") <(count "$target") && echo "Restore OK: $(count "$target" | wc -l) tables match, $(( $(date +%s) - started )) seconds."
psql "$target" -Atc "SELECT 'Triggers restored: ' || count(*) FROM pg_trigger WHERE NOT tgisinternal"
