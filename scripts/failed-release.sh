#!/usr/bin/env bash
# Simulate a rejected replacement. The candidate cannot contact any database.
set -euo pipefail
cd "$(dirname "$0")/.."
url=http://127.0.0.1:3000/api/v1/ops/health/readiness
curl -fsS "$url" |grep -q '"UP"'
id=$(docker compose --profile app images -q api |head -1)
[[ -n "$id" ]]
started=$(date +%s%3N)
log=$(mktemp)
export DB_PASSWORD="$(openssl rand -hex 24)" SESSION_SECRET="$(openssl rand -hex 32)"
if timeout 45 docker run --rm --network none -e PGHOST=127.0.0.1 -e PGPORT=1 \
   -e DB_PASSWORD -e SESSION_SECRET "$id" >"$log" 2>&1; then
  echo 'Candidate should not start with an unreachable DB' >&2
  exit 1
else
  result=$?
fi
[[ $result == 1 ]]
grep -qi 'ECONNREFUSED\|connection refused\|connection to .* refused' "$log"
curl -fsS "$url" |grep -q '"UP"'
echo "Candidate failed startup after $(( $(date +%s%3N)-started )) ms. Original target remains ready."
