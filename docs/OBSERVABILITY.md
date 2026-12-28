# Operating the local demo

With the app running, start the optional services with
`docker compose --profile app --profile monitor up -d --no-deps prometheus grafana`.
Open localhost:9090/targets and localhost:3001. Check both API instances
before reading the dashboard. Use the local Grafana admin secret from .env.

| Symptom | First check | Action |
|---|---|---|
| Requests fail after restart | /api/v1/ops/health/liveness and /readiness | If only readiness fails, check database reachability, credentials and schema |
| Bookings slow | doserelay_pool_pending, doserelay_pool_wait_seconds_bucket and doserelay_lock_waiters | Compare one busy drive with multiple drives before resizing |
| Notifications delayed | doserelay_oldest_seconds, doserelay_failed and doserelay_worker_age_seconds | Check worker logs and whether the affected event exhausted retries |
| Slow Node callbacks | nodejs_eventloop_lag_seconds, process_cpu_seconds_total and nodejs_heap_size_used_bytes | Compare CPU saturation and garbage collection with pool wait |

Use a request ID from an API error to search Pino logs. HTTP latency labels
use route templates. Avoid account IDs, cookies and request bodies in logs.
The optional OpenTelemetry preload starts only with OTEL_EXPORTER_OTLP_ENDPOINT
set before startup. Use an authorized local receiver. The default stack sends
nothing to a tracing service. Loki and Tempo are outside the lightweight demo.

The operational targets are under 1% booking 5xx responses and booking p95
below one second over five minutes with at least 100 requests. The 500 ms
burst experiment is a separate, harder target. The worker heartbeat is
shared across replicas and only measures sweep progress. Run
scripts/check-alerts.sh for deterministic Prometheus rule tests.
