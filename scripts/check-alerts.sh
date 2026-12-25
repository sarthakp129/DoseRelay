#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker run --rm --entrypoint /bin/promtool --workdir /rules \
  -v "$PWD/monitoring/alerts.yml:/rules/alerts.yml:ro" \
  -v "$PWD/monitoring/alerts.test.yml:/rules/alerts.test.yml:ro" \
  prom/prometheus:v3.5.0 test rules alerts.test.yml
