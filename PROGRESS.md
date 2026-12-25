# DoseRelay handoff

Goal — trustworthy synthetic appointment allocation and FIFO redistribution during
bursts. The working local demo covers the core roadmap through recovery experiments.
Cloud deployment, a full security review and final portfolio sign-off remain pending.

## Verified locally

- Java 21 API and separate worker, React, PostgreSQL 17, five Flyway migrations.
  Session auth, CSRF, synthetic accounts, clinic scope, publishing, search, booking,
  cancellations, waitlist offers, acceptance, decline, expiry, check-in and inbox.
- Ten JUnit/Testcontainers cases passed with no skips on Maven verification.
  Seven Playwright cases passed using two Java processes and the real worker. Includes
  two-replica replay, staff isolation, metrics, mobile resident flow, unattended
  expiration, staff check-in and database recovery. npm ci, formatting, TypeScript and Vite passed.
  npm audit reported zero known vulnerabilities at that run.
- Non-root Compose stack ran with two API replicas. Browser login and discovery
  through Nginx verified. Prometheus scraped both APIs. Grafana provisioned 18
  panels and returned healthy. Public plugin metadata retrieval received 403.
- k6 races, reversed contention comparison, progressive reads, worker backlog,
  interrupted API and startup rejection measured in BENCHMARKS.md. Synthetic
  fixture tests/deployment/rollback.sh verified shell branching for healthy and
  unhealthy releases. Terraform 1.14.3 fmt, backend-disabled init and validate
  passed. Combined frontend/backend image target bundled served HTML and JS.

## Security and GitHub checkpoint

- Work is on feat/doserelay in [PR 1](https://github.com/sarthakp129/DoseRelay/pull/1).
  Hosted Verify passed on fff71d5, 7bf4af9, 443d3fc and 061d919. Check each later SHA. Earlier runs
  exposed an invalid scanner action reference and a browser installer failure.
  The replacement uses a digest-pinned Trivy container and the runner's Chrome.
- Spring Boot 4.2.1, Testcontainers 2 and Java 21 passed the backend and browser
  suites. A mocked SQS client with committed PostgreSQL events covers send failure,
  retry, duplicate deliveries and withholding acknowledgement for unknown events.
- Local Trivy 0.70.0 found zero fixable HIGH or CRITICAL vulnerabilities in the
  API, web and bundled image scans on this revision. This excludes unfixed
  findings, lower severities and third-party monitoring/database images.

## Limits and next action

The one-shot migration job and separate API and worker roles passed disposable
PostgreSQL privilege checks and end-to-end tests. Verified distinct runtime logins
in Compose. The role split is represented in Terraform but untested on RDS.

1. The new paced write failover exercise found and fixed delayed upstream
   connection attempts. Five Prometheus rules including worker sweep freshness passed
   promtool tests. A 500-user burst initially lost two requests. Limiting in-flight
   booking transactions per API yielded 100 confirmations, 400 waiting and 500
   inbox rows on rerun. Burst p95 remained 2.92 s. Short steps at 10, 25 and 50
   writes/s passed with inbox ownership checks. Next repeat for sustained
   intervals with fresh accounts and isolated CPU and memory measurements.
   See BENCHMARKS for the current limits.
2. Password rotation is manual. Keep shared synthetic accounts isolated. Add
   throttling beyond Nginx, pagination beyond 100 drives/inbox items, consistent
   error bodies and accessibility checks. UI polls every ten seconds.
3. No AWS plan/apply, live SQS/DLQ, RDS TLS verification, OIDC, live rollout or
   rollback. RDS CA download was blocked on this machine. See DEPLOYMENT.
   Add alert routing before operational use.
   Kubernetes and other optional tools have no measured justification.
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

## Staff pagination checkpoint

Revision 771b452 passed backend `./mvnw -o clean verify` (11 cases),
frontend `npm ci --prefer-offline && npm run check && npm run build` and
`CHROMIUM_PATH=/usr/bin/chromium scripts/e2e.sh` (7 cases). Verified paging
and search across 101 records with check-in, plus 20,000 global ranks in
Testcontainers. See BENCHMARKS for the page SQL comparison. Next split
demo credentials and harden direct API access before deployment.

## Security checkpoint

073c0b2 passed the same Maven, npm and browser commands as 771b452 (12 Java,
8 Playwright). Terraform 1.14.3 validate passed. The first browser attempt
failed because the harness regenerated passwords after seeding. The fixed run
verified operator Basic auth, the eleventh cross-replica login returning 429,
CSP and check-in. No AWS calls. Next add serialized deferred capacity checks
and bounded list cursors.

## Capacity and paging checkpoint

9961fe5 passed the same Maven, npm and browser checks (14 Java, 8 Playwright).
Direct competing inserts and an over-capacity offer were tested on PostgreSQL 17.
Clinics, drives and inbox were tested with 150-row fixtures. A clean checkout
started five paired burst and paced runs with taskset. Results pending.
Next verify notification requeue and the explicit seven-day replay window.

## Delivery recovery checkpoint

b7c9e97 passed the standard Maven, npm and browser sequence (15 Java and 9
Playwright cases), plus scripts/check-alerts.sh. Tested eight mocked send
failures, audited single requeue, role denial, replay retention and delivery.
Two synthetic worker lookup comparisons are in BENCHMARKS. Next unify the
API error contract and add OpenAPI and CI coverage.

## API contracts checkpoint

2fe3f98 passed backend ./mvnw -o clean verify (16 tests), frontend npm ci
--prefer-offline, npm run check, npm run build and scripts/e2e.sh with
system Chromium (10 passed). Verified generated OpenAPI for booking and
problem responses. JaCoCo created backend/target/site/jacoco. The weekly
npm audit is independent of PR CI. Next run component and accessibility tests.

## Portal and packaging checkpoint

db9e511 passed the standard backend and frontend builds, 16 Java tests, two
Vitest component tests, ESLint and 11 Playwright tests including axe checks
for login and drive discovery. An earlier test collided with the media
capture project on port 15433. Running the full sequence serially passed.
Captured the local two-session flow with Chromium. MIT license selected
by the owner. The GitHub integration denied description and topic updates
(HTTP 403). Next validate the state bootstrap and demo alarms.

### Optional AWS lab
At cbd0671 the local suite passed 16 Java, 2 component and 11 browser tests.
Terraform 1.14.3 fmt -check, init -backend=false -lockfile=readonly and validate
passed in both roots. No plan or apply.
