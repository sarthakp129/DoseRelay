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
run_race() {
  docker run --rm -i --network "${COMPOSE_PROJECT_NAME}_default" \
    -e USERS -e PREP_SECONDS -e DEMO_PASSWORD -e WRITE_FAILOVER -e NO_PROXY=api,web \
    grafana/k6:1.5.0 run -q - <tests/load/race.js
}
sql() { docker compose exec -T db psql -U doserelay -v ON_ERROR_STOP=1 -Atc "$1"; }
result=0
if [[ ${WRITE_FAILOVER:-0} == 1 ]]; then
  [[ $USERS == 100 && ${COMPARE:-0} == 0 && ${RECOVERY:-0} == 0 ]] || exit 2
  replica=$(docker compose ps -q api | head -1)
  run_race &
  load=$!
  for i in {1..180}; do
    kill -0 "$load" || { wait "$load"; exit 1; }
    count=$(sql "SELECT count(*) FROM appointment_entries")
    if (( count >= 20 )); then break; fi
    sleep 0.5
  done
  (( count >= 20 && count < USERS ))
  echo "Stopping one replica after $count committed entries"
  docker stop "$replica" >/dev/null
  after=$(sql "SELECT count(*) FROM appointment_entries")
  echo "$after entries committed when stop completed"
  (( after < USERS ))
  wait "$load" || result=$?
else
  run_race || result=$?
fi
# A failed latency or network check must still report committed database state.
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U doserelay <tests/load/integrity.sql
[[ $(sql "SELECT count(*) FROM appointment_entries") == "$USERS" ]]
# Keep the disposable DB alive until every booking has reached its resident.
for i in {1..60}; do
  delivered=$(sql "SELECT count(*) FROM notification_inbox")
  if [[ $delivered == "$USERS" ]]; then break; fi
  sleep 1
done
echo "Inbox deliveries: $delivered / $USERS"
[[ $delivered == "$USERS" ]]
if (( result != 0 )); then exit "$result"; fi
if [[ ${RECOVERY:-0} == 1 ]]; then scripts/recovery.sh; fi
if [[ ${COMPARE:-0} == 1 ]]; then scripts/compare.sh; fi
