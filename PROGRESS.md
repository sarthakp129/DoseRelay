# DoseRelay development notes

The local synthetic demo supports booking, cancellation, FIFO offers, expiry,
check-in and inbox delivery. Current focus is understanding failed requests in
the 500-resident experiment. The AWS lab remains optional and undeployed.

## Four-role portal • e6aac36

The Node application now provisions a separate admin, supports synthetic resident signup, hospital onboarding, staff assignment, account suspension and a searchable admin history. Follow the four-role exercise in README. Run scripts/setup.sh to generate ADMIN_PASSWORD before upgrading an existing demo. Read MIGRATION.md before changing volumes.

Local checks on the implementation working tree committed as e6aac36, using Java 21, Node 24, Docker PostgreSQL 17 and system Chromium:

- Server npm ci --ignore-scripts, build with the restricted-network option from MIGRATION.md, npm run check and scripts/node-test.sh passed. All 19 tests passed on a fresh cluster, including concurrent booking, publish versus deactivation, restricted worker grants, duplicate registration and stale staff sessions. Integrity SQL passed.
- scripts/node-test.sh upgrade passed 18 tests and the Flyway recheck before the additional worker-grant test was added. The migration also ran twice on a fresh cluster.
- Frontend npm ci, npm run check (two tests), npm run build and CHROMIUM_PATH=/usr/bin/chromium scripts/node-e2e.sh passed. All 12 browser journeys passed, including mobile onboarding through booking and an axe check of the admin directory.
- The Java reference passed backend ./mvnw -o clean verify (16 tests) after selecting JDK 21. scripts/e2e.sh passed all 11 original journeys. The new Node-only journey is excluded for the Java reference.
- Terraform fmt -check and validate passed in infrastructure/terraform with installed providers. Compose configuration validated. No AWS deployment or new k6 measurements.

The 500-request integration test initially hit the three-second pool checkout limit. Combining database calls alone did not resolve it. One jittered retry now handles the initial writer queue timeout before any SQL. A second checkout timeout returns 503. The timeout and concurrency assertions are unchanged. The driver currently identifies this condition by message text. Additional waiting can increase tail latency.

Next measure retry frequency and latency under the same controlled load with hot and independent drives. Check the hosted verification for this branch separately. The older migration notes below are historical. PR 10 merged at 05dd919.

## Tested milestones

Each row records the code revision tested locally before the documentation
commit. The same sequence was run from the repository root with cached Maven
dependencies, Docker and system Chromium. A fresh setup is in [README](README.md).

~~~bash
(cd backend && ./mvnw -o clean verify)
(cd frontend && npm ci --prefer-offline && npm run check && npm run build)
CHROMIUM_PATH=/usr/bin/chromium scripts/e2e.sh
~~~

| Revision | Main change | Java | Component | Playwright |
|---|---|---:|---:|---:|
| 771b452 | Staff paging, search, global ranks with 20,000 waiters | 11 | — | 7 |
| 073c0b2 | Role credentials, shared login limits, headers and request IDs | 12 | — | 8 |
| 9961fe5 | Deferred capacity guard and 150-row paging fixtures | 14 | — | 8 |
| b7c9e97 | Outbox failure recovery, seven-day replay retention, alert rules | 15 | — | 9 |
| 2fe3f98 | Problem responses, operator OpenAPI and JaCoCo | 16 | — | 10 |
| db9e511 | Keyboard navigation, UI modules, references and axe scans | 16 | 2 | 11 |
| cbd0671 | Optional state storage, cost alerts and worker signal | 16 | 2 | 11 |
| 96c4c9a | Load test diagnostics and repeat-run report | 16 | 2 | 11 |

- At 96c4c9a, scripts/check-alerts.sh passed. The report read all ten tagged
  runs and returned failure as expected for one incomplete burst. The manual
  workflow's p95 check rejected a recorded 3090 ms and accepted 85.61 ms locally.
- A separate scripts/race.sh 500 run on 96c4c9a passed SQL integrity, 100
  confirmed, 400 waiting and 500 matching deliveries. Booking p95 was 3.30 s.
- Terraform 1.14.3 fmt -check, init -backend=false -lockfile=readonly and
  validate passed for both roots at cbd0671. No AWS plan, apply, live queue,
  RDS TLS, OIDC deployment, alarm delivery or rollback has been tested.
- [Benchmarks](BENCHMARKS.md) covers the load runs, SQL plans, replica loss,
  database interruption and backlog recovery. Earlier exploratory trials have
  different revisions and experimental controls.
- [GitHub Actions](https://github.com/sarthakp129/DoseRelay/actions/workflows/verify.yml)
  records hosted checks by commit. GitHub rejected edits to repository topics
  and description with HTTP 403. Code pushes and pull requests were allowed.

## Limits and next experiment

Each role group uses a shared synthetic credential. Keep the demo private.
Password rotation is manual. Resident appointment history is unpaged.
The portal polls every ten seconds. Automated axe checks cover only login
and resident discovery. A successful SQL integrity check can coexist with
failed requests, as burst 2 showed.

For the next measurement, run scripts/benchmark-series.sh on an otherwise idle
Linux host. Record CPU throttling and pool wait alongside setup failures by
request ID. Compare the same configuration before changing pool sizes. Keep
raw logs private. See [Learning](LEARNING.md) for the walkthrough and
[Deployment](DEPLOYMENT.md) for the cost and approval boundary.

## TypeScript migration

The table above describes the Java reference. Node.js now serves Compose.
Base 8f2b393 passed ./mvnw -o clean verify (16), frontend npm ci, check and
build (2) and scripts/e2e.sh (11). The Express implementation at 8d6968a
uses the same browser contracts. scripts/node-test.sh upgrade passed 9
Vitest tests including real 100 and 500 request races, replays and outbox
recovery, then Flyway verified V8. The first mobile test exposed a blank
date mismatch. The corrected run passed all 11 journeys. The original k6
client uses arbitrary 128-bit UUID-shaped request keys. Strict version checks
initially rejected all five bookings. The compatible GUID validator passed
the repeated 5, 10, 50 and 100 resident runs including delivery and SQL checks.
The two-API Compose preview served the mobile resident portal. The reference
implementation stays available while the larger experiments run.

## Migration verification after 64ea645

- npm ci --ignore-scripts, npm run build, npm run check and npm audit in
  server passed with the patched dependency lock. scripts/node-test.sh upgrade
  passed 13 cases including 20,000 waiters, direct concurrent writes, foreign
  check-in rejection and cursor ties. scripts/node-e2e.sh passed all 11 browser
  journeys. Frontend check and build passed with two component tests. Alert
  rules and the simulated release rollback test passed.
- All six corrected Node bursts passed integrity and delivery gates. The
  500-user booking p95 was 2.10 s. See BENCHMARKS.md for the comparison.
- Grafana listed DoseRelay operations. Both Prometheus targets reported up.
  Terraform validation passed and Helm lint and optional template rendering
  passed. Kubernetes, live SQS, tracing export and AWS remain unverified.
- GitHub run 52098753740 rejected the original Node image. A local scan
  identified npm's bundled tar. The rebuilt runtime leaves package managers
  out and passed the local fixable HIGH/CRITICAL gate using cached Trivy data.
  Check the hosted Verify run for the new revision before merging PR 10.
- Next experiment after merge: repeat the 500-resident burst on an idle
  machine with isolated CPU accounting. The shared host could not attribute
  CPU and memory to individual containers reliably.
