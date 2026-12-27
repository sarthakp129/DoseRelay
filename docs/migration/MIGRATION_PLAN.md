# Migrating DoseRelay from 8f2b393

The starting checkout was clean. Spring serves a React client via Nginx, with
two JDBC API pools, scheduled worker, PostgreSQL 17 and Flyway V1–V8.
The original Java build passed 16 tests locally. The shared HTTP contract is
frontend/tests, including loss of the database, two replicas and 11 login attempts.
The existing burst results include one incomplete run. A framework change
alone cannot remove serialization on one drive.

| Existing behavior | Replacement | Required evidence |
|---|---|---|
| Spring Security, JDBC sessions | Express, signed cookie, PostgreSQL session store, BCrypt, shared login buckets | Playwright login, CSRF, role and logout across replicas |
| Directory and validation | Prisma account lookup, parameterized SQL pages, Zod | scoped check-in, cursor ties, totals |
| JDBC allocation | one pg client per READ COMMITTED transaction | final-seat races, replay, rollback and database guards |
| Scheduled expiry and outbox | separate Node process, same leases and inbox | expiry, retry, deduplication, worker restart |
| Actuator and Micrometer | probes, Pino, prom-client and optional tracing | database outage, scrape and alert tests |
| Compose and CI | non-root Node image, existing Nginx and PostgreSQL | build, two replicas, browser and k6 gates |

## Order and rollback

1. Freeze the Java revision and run its build, browser contracts and baseline.
2. Add strict Node 24 TypeScript, a versioned SQL runner and session storage.
   Reuse SQL including definer functions and deferred triggers. Never use ORM
   schema push. Adopt only matching Flyway history. Test fresh and upgrade paths
   on disposable clusters. Keep owner credentials out of runtime containers.
3. Port auth, discovery, allocation and worker in that order. Validate the HTTP
   contract against both versions. Do not mix session formats. Cut over all
   API and worker processes together with a fresh login.
4. Verify Compose, metrics, CI and performance. Separate setup errors from
   rejected bookings. Keep optional orchestration behind parity checks.
5. For rollback stop writers, inspect committed counts, return to the previous
   images against an upgraded Java database and sign in again. Leave additive
   tables intact. A fresh Node-only database has no Flyway history, so use a
   separate restored Java snapshot for that path. Never reset a shared volume.

Budget is local only. No cloud calls or paid infrastructure are needed.
