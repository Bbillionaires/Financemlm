#!/usr/bin/env bash
# Starts the built site and a worker against a fresh, seeded database used only by the browser tests.
set -euo pipefail
export DATABASE_URL="${E2E_DATABASE_URL:-postgresql://app:app@localhost:5432/marketplace_e2e}" PORT=3100
[[ "$DATABASE_URL" == *_e2e ]] || { echo "refusing: the database name must end in _e2e" >&2; exit 1; }
export HOSTNAME=127.0.0.1 APP_URL=http://localhost:3100 APP_ENV=test APP_MODE=sandbox REQUIRE_STAFF_MFA=false SEED_PASSWORD=Demo-Password-2026!
export BETTER_AUTH_SECRET=e2e-only-secret-e2e-only-secret-0001 SIGNING_SECRET=e2e-only-secret-e2e-only-secret-0002
export STORAGE_PROVIDER=local LOCAL_STORAGE_DIR="$PWD/.data/e2e-storage" SCANNER_PROVIDER=dev-signature EMAIL_PROVIDER=dev
[[ -f .next/standalone/server.js ]] || { echo "run npm run build first" >&2; exit 1; }
psql "${DATABASE_URL%/*}/postgres" -qc "DROP DATABASE IF EXISTS \"${DATABASE_URL##*/}\" WITH (FORCE)" -c "CREATE DATABASE \"${DATABASE_URL##*/}\""
npx prisma migrate deploy >/dev/null
npm run -s db:seed
npx tsx --conditions=react-server src/worker.ts & worker=$!
node .next/standalone/server.js & web=$!
trap 'kill $worker $web 2>/dev/null || true' EXIT INT TERM
wait $web
