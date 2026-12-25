#!/usr/bin/env bash
# Compare idle sweep cost while all waiters remain eligible.
set -euo pipefail
cd "$(dirname "$0")/.."
src=backend/src/main/java/in/doserelay/Worker.java
old=$(git show 9961fe5:$src | sed -n '/^SELECT DISTINCT e.drive_id/,/^LIMIT 100/p')
new=$(sed -n '/^SELECT drive_id FROM appointment_entries/,/^ORDER BY 1 LIMIT 100/p' "$src")
[[ -n "$old" && -n "$new" ]]
db=$(docker run --rm -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine)
trap 'docker stop "$db" >/dev/null' EXIT
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
{
  cat backend/src/main/resources/db/migration/V*.sql
  cat <<'SQL'
INSERT INTO clinics(name,district,location) VALUES ('Demo','D','L') RETURNING id AS clinic \gset
INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
VALUES (:'clinic',1,now()-interval '1 day',now()+interval '1 hour',now()+interval '2 hours',now()) RETURNING id AS drive \gset
INSERT INTO accounts(login,password_hash,role) SELECT 'sweep'||i,'unused','RESIDENT' FROM generate_series(1,28000) i;
INSERT INTO appointment_entries(drive_id,resident_id,state) SELECT :'drive',id,'WAITING' FROM accounts;
SQL
  for n in 57000 115000; do
    cat <<SQL
INSERT INTO appointment_entries(drive_id,resident_id,state)
SELECT :'drive',(SELECT id FROM accounts LIMIT 1),'CANCELLED' FROM generate_series(1,$n);
VACUUM ANALYZE appointment_entries;
ANALYZE vaccination_drives;
SET ROLE doserelay_worker;
EXPLAIN (ANALYZE,BUFFERS,TIMING OFF) $old;
EXPLAIN (ANALYZE,BUFFERS,TIMING OFF) $new;
RESET ROLE;
SQL
  done
} | docker exec -i "$db" psql -X -v ON_ERROR_STOP=1 -U postgres
