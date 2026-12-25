#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="drtest$(openssl rand -hex 6)" DB_PORT=15433
export API_DB_PASSWORD="$(openssl rand -hex 24)" WORKER_DB_PASSWORD="$(openssl rand -hex 24)"
export STAFF_PASSWORD="$(openssl rand -hex 16)" OPERATOR_PASSWORD="$(openssl rand -hex 16)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)" DEMO_PASSWORD="$(openssl rand -hex 16)"
export SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$DB_PORT/doserelay"
export OFFER_SECONDS=6 QUEUE_URL=""
export API_TARGET=http://127.0.0.1:18090
log=$(mktemp -d)
cleanup() {
  for pid in ${api:-} ${web:-} ${worker:-} ${second:-}; do kill "$pid" 2>/dev/null || true; done
  docker compose down -v
}
trap cleanup EXIT
docker compose up -d --wait db
DB_PASSWORD="$POSTGRES_PASSWORD" java -jar backend/target/doserelay-0.1.0-SNAPSHOT.jar --spring.profiles.active=migrate,demo >"$log/migrate" 2>&1 || { tail -30 "$log/migrate"; exit 1; }
docker compose exec -T db psql -U doserelay -v ON_ERROR_STOP=1 <tests/deployment/permissions.sql
export STAFF_PASSWORD="$(openssl rand -hex 16)" OPERATOR_PASSWORD="$(openssl rand -hex 16)"
export DB_PASSWORD="$API_DB_PASSWORD" SPRING_PROFILES_ACTIVE=api
java -jar backend/target/doserelay-0.1.0-SNAPSHOT.jar --server.port=18090 >"$log/api" 2>&1 &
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
DB_PASSWORD="$WORKER_DB_PASSWORD" java -jar backend/target/doserelay-0.1.0-SNAPSHOT.jar --spring.profiles.active=worker >"$log/worker" 2>&1 &
worker=$!
java -jar backend/target/doserelay-0.1.0-SNAPSHOT.jar --spring.profiles.active=api --server.port=18091 >"$log/second" 2>&1 &
second=$!
echo "Service logs in $log"
curl -fs --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:18091/api/v1/ops/health/readiness >/dev/null
kill -0 "$second" "$worker"
(cd frontend && exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15173) >"$log/web" 2>&1 &
web=$!
curl -fs --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:15173 >/dev/null
kill -0 "$web"
(cd frontend && ./node_modules/.bin/playwright test --workers=1)
