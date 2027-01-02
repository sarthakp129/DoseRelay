#!/usr/bin/env bash
# Create only missing local values. Existing secrets belong to the persistent volume.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ -L .env ]]; then echo 'Refusing to modify a linked file' >&2; exit 1; fi
for key in SESSION_SECRET POSTGRES_PASSWORD DEMO_PASSWORD STAFF_PASSWORD OPERATOR_PASSWORD ADMIN_PASSWORD GRAFANA_PASSWORD API_DB_PASSWORD WORKER_DB_PASSWORD; do
  if [[ -f .env ]] && grep -q "^$key=" .env; then
    grep -q "^$key=." .env || { echo "Set the blank $key in .env before starting" >&2; exit 1; }
  else
    secret=$(openssl rand -hex 24)
    printf '\n%s=%s\n' "$key" "$secret" >>.env
  fi
done
docker compose --profile app config -q
