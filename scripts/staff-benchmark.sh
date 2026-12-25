#!/usr/bin/env bash
# Read only committed SQL, in a disposable PostgreSQL with no network or host volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
revision=${1:-HEAD}
src=backend/src/main/java/in/doserelay/Directory.java
db=$(docker run -d --rm --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine)
trap 'docker stop "$db" >/dev/null' EXIT
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
echo "Benchmarking $(git rev-parse "$revision")"
sql=$(git show "$revision:$src")
if grep -q 'STAFF_PAGE' <<<"$sql"; then
  query=$(sed -n '/^WITH ranked AS (/,/^LIMIT ?/p' <<<"$sql")
else
  query=$(sed -n '/^SELECT e.id,e.drive_id/,/^ORDER BY e.queue_no DESC/p' <<<"$sql")
  query=${query//"e.resident_id=? AND ?='RESIDENT'"/"false"}
fi
[[ -n $query ]]
query=${query/"d.clinic_id=?"/"d.clinic_id=:'clinic'"}
query=${query/"d.id=?"/"d.id=:'drive'"}
query=${query/"e.drive_id=?"/"e.drive_id=:'drive'"}
query=${query/"queue_no<?"/"queue_no<9223372036854775807"}
query=${query/"LIKE ?"/"LIKE '%'"}
query=${query/"LIMIT ?"/"LIMIT 101"}
{
  cat backend/src/main/resources/db/migration/V*.sql
  echo "SELECT version();"
  for n in 500 5000 20000; do
    cat <<SQL
INSERT INTO clinics(name,district,location) VALUES ('Demo','D','L') RETURNING id AS clinic \gset
INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
VALUES (:'clinic',1,now()-interval '1 day',now()+interval '1 hour',now()+interval '2 hours',now()) RETURNING id AS drive \gset
WITH users AS (INSERT INTO accounts(login,password_hash,role) SELECT 'load$n-'||i,'unused','RESIDENT' FROM generate_series(1,$n) i RETURNING id)
INSERT INTO appointment_entries(drive_id,resident_id,state) SELECT :'drive',id,'WAITING' FROM users;
VACUUM ANALYZE appointment_entries;
SET ROLE doserelay_api;
EXPLAIN (ANALYZE,BUFFERS,TIMING OFF) $query;
RESET ROLE;
SQL
  done
} | docker exec -i "$db" psql -X -v ON_ERROR_STOP=1 -U postgres
