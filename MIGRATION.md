# Running the TypeScript migration

The default Docker Compose app runs Node 24, Express 5 and PostgreSQL 17.
The [assessment](docs/migration/MIGRATION_PLAN.md) records the starting point.
The Java reference is preserved in backend/ and at commit 8f2b393.

## Which path to use

- New demo. Follow README. Use a new Compose project name to isolate data.
- Local development. Build server with npm ci --ignore-scripts and npm run build.
  On a restricted Linux network, use `PRISMA_SCHEMA_ENGINE_BINARY=/bin/false npm run build`.
  This uses the JavaScript client generator without downloading the native DDL
  engine. Schema changes use SQL exclusively.
- Browser contracts. Build frontend and server, then run scripts/node-e2e.sh.
  Run scripts/e2e.sh after a Java build to compare the shared journeys. The V10 administration journey is Express-only.
- Upgrade exercise. With JDK 21, build backend using ./mvnw clean verify.
  Run scripts/node-test.sh upgrade. It creates a disposable PostgreSQL container
  on 15434, initializes Flyway V1–V8, runs the Node migrator twice, tests both
  database identities and checks Flyway again. Plain scripts/node-test.sh
  starts fresh. These scripts remove only their randomized Compose projects.

## Existing synthetic volumes

Back up the database before cutover. Keep the original environment and
credentials private. Stop the old API and worker. Do not mix versions.
The new migrator takes an advisory transaction lock, compares Flyway filenames
and checksums, and records SHA-256 digests for the shared SQL plus V9 and V10.
Unexpected history or an unknown accounts table aborts adoption. No schema
push is used. V9 adds a session table. Users sign in again. Run scripts/setup.sh
to generate SESSION_SECRET once for all replicas and ADMIN_PASSWORD for the migration.
V10 preserves clinic IDs, drive IDs, appointment history and existing account hashes.
It provisions admin on new and upgraded demos and marks the original seed accounts for rotation.
Do not run the legacy Java app on a V10 volume. It cannot enforce the new access controls.
Use the original snapshot for a Java rollback. Never point this demo's
role provisioning at a shared cluster.

If the upgrade fails, keep writers stopped. Check the migration logs and
compare counts using tests/load/integrity.sql. For a previously Java-owned
database, restart the old code and the original credentials after checking
Flyway history. Invalidate old sessions before admitting traffic. A fresh
Node database has no Flyway ledger. Use an isolated Java snapshot instead.
Returning to a snapshot loses later changes unless explicitly reconciled.
The automated check verifies schema compatibility, not a live traffic rollback.

## Code map

| Capability | File |
|---|---|
| Role secrets, checksum adoption and synthetic seed | server/src/migrate.ts |
| CSRF, login limits and revocable sessions | server/src/auth.ts |
| HTTP validation and ownership | server/src/app.ts and directory.ts |
| Transaction boundary and pools | server/src/db.ts |
| FIFO, offers, replay and SQL | server/src/allocation.ts and sql.ts |
| Delivery and sweep scheduling | server/src/delivery.ts and worker.ts |
| Metrics and opt-in tracing | server/src/metrics.ts and tracing.ts |

Prisma reads accounts through the pg adapter. It does not own the schema.
The CLI dependencies effect and mysql2 have patch overrides for security
advisories. The API does not use MySQL. Keep dependency audits and client
generation checks when changing versions.

## CI

~~~mermaid
flowchart LR
  PR --> Java[Java reference tests]
  Java --> Web[React checks and original browser contract]
  Web --> Node[TypeScript checks and database upgrade]
  Node --> E2E[Two Express processes and browser tests]
  E2E --> Infra[Alert tests and Terraform validation]
  Infra --> Image[Build and scan candidate]
  Image --> Gate{Manually approved release}
  Gate --> ECR --> ECS
~~~

Normal verification ends at the image scan. See DEPLOYMENT.md for the
separate cloud approval and cost boundary. No cloud credentials are needed
to run the demo or integration tests.

## Evidence and study notes

- [API and state diagrams](ARCHITECTURE.md)
- [Performance comparison and experimental limits](BENCHMARKS.md)
- [Transaction walkthrough](docs/DATABASE_CONCURRENCY.md)
- [Monitoring and diagnosis](docs/OBSERVABILITY.md)
- [Migration failures](docs/INCIDENT_REPORTS.md)
- [Interview practice](docs/INTERVIEW_PREPARATION.md)
- [Defensible project bullets](docs/RESUME_POINTS.md)
- [Infrastructure estimates, approvals and teardown](DEPLOYMENT.md)

The local demo uses no paid services. Operational cost depends on region
and duration. The earlier AWS estimate is illustrative and needs current
pricing before any lab. No cloud deployment or production SLA is claimed.
