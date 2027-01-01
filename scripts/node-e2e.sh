#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="drtest$(openssl rand -hex 6)" DB_PORT=15433
export API_DB_PASSWORD="$(openssl rand -hex 24)" WORKER_DB_PASSWORD="$(openssl rand -hex 24)"
export ADMIN_PASSWORD="$(openssl rand -hex 24)"
export STAFF_PASSWORD="$(openssl rand -hex 16)" OPERATOR_PASSWORD="$(openssl rand -hex 16)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)" DEMO_PASSWORD="$(openssl rand -hex 16)"
export PGHOST=127.0.0.1 PGPORT=$DB_PORT SESSION_SECRET="$(openssl rand -hex 32)"
unset SECURE_COOKIES ROTATE_DEMO_CREDENTIALS RDS_CA
export OFFER_SECONDS=6 QUEUE_URL=""
export API_TARGET=http://127.0.0.1:18090
log=$(mktemp -d)
cleanup() {
  for pid in ${api:-} ${web:-} ${worker:-} ${second:-}; do kill "$pid" 2>/dev/null || true; done
  docker compose down -v
}
trap cleanup EXIT
docker compose up -d --wait db
(cd server && DB_PASSWORD="$POSTGRES_PASSWORD" APP_ROLE=migrate node dist/migrate.js) >"$log/migrate" 2>&1 || { tail -30 "$log/migrate"; exit 1; }
docker compose exec -T db psql -U doserelay -v ON_ERROR_STOP=1 <tests/deployment/permissions.sql
export DB_PASSWORD="$API_DB_PASSWORD" APP_ROLE=api
PORT=18090 node server/dist/server.js >"$log/api" 2>&1 &
api=$!
ready() {
  for i in {1..60}; do
    kill -0 "$api" || return 1
    if curl -fs "$API_TARGET/api/v1/ops/health/readiness" >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
ready || { tail -30 "$log/api"; exit 1; }
DB_PASSWORD="$WORKER_DB_PASSWORD" APP_ROLE=worker node server/dist/worker.js >"$log/worker" 2>&1 &
worker=$!
PORT=18091 node server/dist/server.js >"$log/second" 2>&1 &
second=$!
echo "Service logs in $log"
curl -fs --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:18091/api/v1/ops/health/readiness >/dev/null
kill -0 "$second" "$worker"
(cd frontend && exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15173) >"$log/web" 2>&1 &
web=$!
curl -fs --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:15173 >/dev/null
kill -0 "$web"
(cd frontend && ./node_modules/.bin/playwright test --workers=1)
