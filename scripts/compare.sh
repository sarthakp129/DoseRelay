#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${COMPOSE_PROJECT_NAME:-} =~ ^dr(race|lab)[0-9a-f]{5,12}$ ]] || exit 2
export DRIVES
DRIVES=$(docker compose exec -T db psql -v ON_ERROR_STOP=1 -U doserelay -Atc "
WITH drives AS (
 INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
 SELECT (SELECT id FROM clinics ORDER BY name LIMIT 1),CASE WHEN i=1 THEN 100 ELSE 10 END,
 now(),now()+interval '1 day',now()+interval '2 days',now() FROM generate_series(1,11) i
 RETURNING id,capacity)
 SELECT string_agg(id::text,',' ORDER BY capacity DESC,id) FROM drives")
docker run --rm -i --network "${COMPOSE_PROJECT_NAME}_default" -e DRIVES -e REVERSE -e DEMO_PASSWORD -e NO_PROXY=api grafana/k6:1.5.0 run -q - <tests/load/compare.js
docker compose exec -T db psql -U doserelay <tests/load/integrity.sql
