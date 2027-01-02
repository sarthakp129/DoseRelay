#!/usr/bin/env bash
# Always generate a separate cluster, never read a developer database URL.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="drtest$(openssl rand -hex 6)" DB_PORT=15434
export PGPORT=$DB_PORT PGHOST=127.0.0.1 APP_ROLE=api
unset RDS_CA QUEUE_URL SECURE_COOKIES ROTATE_DEMO_CREDENTIALS
for key in POSTGRES_PASSWORD DEMO_PASSWORD OPERATOR_PASSWORD ADMIN_PASSWORD STAFF_PASSWORD SESSION_SECRET API_DB_PASSWORD WORKER_DB_PASSWORD; do
  export "$key=$(openssl rand -hex 24)"
done
cleanup(){ docker compose down -v; }
trap cleanup EXIT
docker compose up -d --wait db
java_migrate(){
  SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$DB_PORT/doserelay" DB_PASSWORD="$POSTGRES_PASSWORD" \
    java -jar backend/target/doserelay-0.1.0-SNAPSHOT.jar --spring.profiles.active=migrate,demo
}
if [[ ${1:-} == upgrade ]]; then java_migrate; fi
migrate(){ (cd server && APP_ROLE=migrate DB_PASSWORD=$POSTGRES_PASSWORD node dist/migrate.js); }
migrate
migrate
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U doserelay < tests/deployment/permissions.sql
(cd server && DB_PASSWORD=$API_DB_PASSWORD npm test)
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U doserelay < tests/load/integrity.sql
if [[ ${1:-} == upgrade ]]; then java_migrate; fi
