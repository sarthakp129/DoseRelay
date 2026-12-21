# DoseRelay handoff

Goal — trustworthy synthetic appointment allocation and FIFO redistribution during
bursts. The working local demo covers the core roadmap through recovery experiments.
Cloud deployment, a full security review and final portfolio sign-off remain pending.

## Verified locally

- Java 21 API and separate worker, React, PostgreSQL 17, four Flyway migrations.
  Session auth, CSRF, synthetic accounts, clinic scope, publishing, search, booking,
  cancellations, waitlist offers, acceptance, decline, expiry, check-in and inbox.
- Nine JUnit/Testcontainers cases passed with no skips on clean Maven verification.
  Six Playwright cases passed using two Java processes and the real worker. Includes
  two-replica replay, staff isolation, metrics, mobile resident flow, unattended
  expiration and database recovery. npm ci, formatting, TypeScript and Vite passed.
  npm audit reported zero known vulnerabilities at that run.
- Non-root Compose stack ran with two API replicas. Browser login and discovery
  through Nginx verified. Prometheus scraped both APIs. Grafana provisioned 18
  panels and returned healthy. Public plugin metadata retrieval received 403.
- k6 races, reversed contention comparison, progressive reads, worker backlog,
  interrupted API and startup rejection measured in BENCHMARKS.md. Synthetic
  fixture tests/deployment/rollback.sh verified shell branching for healthy and
  unhealthy releases. Terraform 1.14.3 fmt, backend-disabled init and validate
  passed. Combined frontend/backend image target bundled served HTML and JS.

## Limits and next action

The one-shot migration job and separate API and worker roles passed disposable
PostgreSQL privilege checks and end-to-end tests. Verified distinct runtime logins
in Compose. The role split is represented in Terraform but untested on RDS.

1. Next rerun the allocation experiment after the privilege split and tie results
   to the exact local source revision. Password rotation is manual. Shared synthetic accounts
   must stay isolated. Add server-side login throttling beyond the Nginx demo path.
2. Cover staff check-in in the browser, pagination beyond 100 drives/inbox items,
   consistent API error bodies and accessibility review. UI polls every ten seconds.
   Booking hot spots exceed 500 ms p95 in some bursts. Test gradual booking traffic
   with isolated resource telemetry and writes during failover.
3. No hosted CI, Trivy verdict, AWS plan/apply, real SQS/DLQ, RDS TLS verification,
   OIDC, live rollout or rollback. RDS CA download was blocked here. See DEPLOYMENT.
   Add alert routing and a worker heartbeat. Kubernetes and other optional tools
   have no measured justification. No remote push or publication.
4. After approval and validation, record cloud evidence, verify teardown, update
   diagrams and rehearse the interview flow in LEARNING. Never claim production
   availability from the local demo.

## Environment notes

README contains portable commands. This cloud instance used JAVA_HOME=/workspace/jdk,
CHROMIUM_PATH=/usr/bin/chromium and a session-only Maven proxy/trust configuration
outside Git (/workspace/maven-env and -s /workspace/settings.xml). With the cache,
./mvnw -o clean verify also worked. Recheck tools and listeners after a restart.
Local ports 3000, 3001, 5433 and 9090 are loopback only. Local passwords are in
the ignored .env file. Do not print them.
