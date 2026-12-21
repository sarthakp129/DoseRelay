#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export USERS=${1:-100}
case "$USERS" in
  100) export PREP_SECONDS=35 ;;
  500) export PREP_SECONDS=160 ;;
  *) echo 'Choose 100 or 500'; exit 2 ;;
esac
export COMPOSE_PROJECT_NAME="drrace$(openssl rand -hex 5)" COMPOSE_PROFILES=app DB_PORT=16435 WEB_PORT=13001
export API_DB_PASSWORD="$(openssl rand -hex 24)" WORKER_DB_PASSWORD="$(openssl rand -hex 24)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)" DEMO_PASSWORD="$(openssl rand -hex 16)"
trap 'docker compose down -v' EXIT
docker compose up --build --scale api=2 -d --wait
docker run --rm -i --network "${COMPOSE_PROJECT_NAME}_default" -e USERS -e PREP_SECONDS -e DEMO_PASSWORD -e NO_PROXY=api grafana/k6:1.5.0 run -q - <tests/load/race.js
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U doserelay <tests/load/integrity.sql
if [[ ${RECOVERY:-0} == 1 ]]; then scripts/recovery.sh; fi
if [[ ${COMPARE:-0} == 1 ]]; then scripts/compare.sh; fi
