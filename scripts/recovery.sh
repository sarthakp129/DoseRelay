#!/usr/bin/env bash
# Only used after a race on an isolated project created by scripts/race.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${COMPOSE_PROJECT_NAME:-} =~ ^dr(race|lab)[0-9a-f]{5,12}$ ]] || exit 2
db() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U doserelay -Atc "$1"; }
load() {
  docker run --rm -i --network "${COMPOSE_PROJECT_NAME}_default" -e ACCOUNT -e DEMO_PASSWORD -e NO_PROXY=web grafana/k6:1.5.0 run -q - <"tests/load/$1.js"
}
export ACCOUNT
ACCOUNT=$(db "SELECT login FROM accounts a JOIN appointment_entries e ON a.id=e.resident_id JOIN vaccination_drives d ON d.id=e.drive_id WHERE capacity=1 AND state='CONFIRMED'")
[[ $ACCOUNT =~ ^resident[0-9]+$ ]]
replica=$(docker compose ps -q api |head -1)
restore() { docker start "$replica" >/dev/null; docker compose start worker; }
trap restore EXIT
docker compose stop worker
load cancel
pending="SELECT count(*) FROM outbox_events WHERE published_at IS NULL"
[[ $(db "$pending") == 2 ]]
start=$(date +%s%3N)
docker compose start worker
for i in {1..60}; do
  if [[ $(db "$pending") == 0 ]]; then break; fi
  sleep 1
done
[[ $(db "$pending") == 0 ]]
echo "Backlog drained after $(( $(date +%s%3N)-start )) ms"
[[ $(db "SELECT count(*) FROM appointment_entries WHERE state='OFFERED'") == 1 ]]
load progressive &
job=$!
sleep 20
kill -0 "$job"
docker stop "$replica"
sleep 15
start=$(date +%s%3N)
docker start "$replica"
for i in {1..50}; do
  if [[ $(docker inspect -f '{{.State.Health.Status}}' "$replica") == healthy ]]; then break; fi
  sleep 1
done
[[ $(docker inspect -f '{{.State.Health.Status}}' "$replica") == healthy ]]
echo "API container healthy after $(( $(date +%s%3N)-start )) ms"
wait "$job"
trap - EXIT
docker compose exec -T db psql -U doserelay <tests/load/integrity.sql
