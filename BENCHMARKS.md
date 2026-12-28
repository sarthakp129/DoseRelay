# Local evidence

## Express migration measurements

Runs used disposable PostgreSQL 17 volumes, two replicas, one worker, 500
synthetic residents available and k6 1.5. Each virtual user signs in once
and attempts one timed write to the same drive. The small runs used one
seat. The larger runs used 100 seats. HTTP/s includes sign-in and waiting
for the barrier. Latency measures the booking request only.

| Runtime | Users | Confirmed / waiting | Booking p95 / p99 (ms) | HTTP failures / attempts | HTTP/s | Inbox |
|---|---:|---:|---:|---:|---:|---:|
| Node | 5 | 1 / 4 | 71.06 / 71.79 | 0 / 26 | 2.58 | 5 |
| Node | 10 | 1 / 9 | 127.14 / 128.68 | 0 / 51 | 5.02 | 10 |
| Node | 50 | 1 / 49 | 250.62 / 255.11 | 0 / 251 | 11.27 | 50 |
| Node | 100 | 1 / 99 | 635.45 / 650.51 | 0 / 501 | 14.03 | 100 |
| Node | 250 | 100 / 150 | 1190 / 1220 | 0 / 1251 | 14.50 | 250 |
| Node | 500 | 100 / 400 | 2100 / 2190 | 0 / 2501 | 15.41 | 500 |
| Java | 500 | 100 / 400 | 2070 / 2140 | 0 / 2501 | 15.39 | 500 |

All six corrected Node cases passed SQL integrity and recipient matching.
The first three met the 500 ms p95 target. Both 500-user trials missed it.
A 30 ms p95 gap in two individual runs is too small to establish a speedup.

Java ran from 8f2b393. The Node series began from the 8d6968a server sources
with compiled files mounted read-only into the Node image to reuse local
layers. During the 100-user setup, the build was refreshed with the dependency
and error handling changes in 64ea645. Use 64ea645 to reproduce the later
runs. No retries were added to make these tests pass. The first five-user
attempt failed five HTTP 400s before the key format fix. See
[incident notes](docs/INCIDENT_REPORTS.md).

Use the README builds, then run `scripts/race.sh 5` and repeat for 10, 50,
100, 250 and 500. Build Java and the frontend in a separate checkout of
8f2b393 for its original `scripts/race.sh 500`. Both 500-user cases use a
160-second preparation barrier, one drive, identical capacity and the same
SQL checks. Java has five general connections with three booking permits.
Node uses five general connections and three separate booking connections.
The pool differences are part of the implementation comparison.

These are single observations on a shared four-CPU, 32 GiB Linux environment.
Other activity overlapped some runs. Rootless Docker reported nearly identical
memory across processes and figures above configured limits. These samples
cannot support per-service utilization claims. The shared disk approached
capacity while copying container layers. With 500 seeded accounts and this
resource limit, no 1,000-user run was attempted. The experiment cannot rank
the two runtimes or establish sustained service capacity.

A single busy drive serializes writes, including the deferred capacity check.
Pool isolation keeps waiting bookings out of session connections, but the
three booking slots still queue on the same lock. To distinguish a pool
timeout from database contention, measure connection wait and lock samples
on repeated runs with one drive versus independent drives. The earlier
incomplete Java run showed acquisition timeouts. Its exact cause remains
unresolved.

## Historical Java evidence

## Five paired runs with 500 residents

The question was whether 500 synthetic residents could book against one drive
with 100 seats. A passing run needed exactly 100 confirmed, 400 waiting, no
failed HTTP attempts, valid SQL invariants and one matching inbox row per booking.
Every burst missed the separate 500 ms p95 target.

| Trial | Burst p95 / p99 (ms) | Burst waiting | Paced p95 / p99 (ms) | Paced waiting |
|---|---:|---:|---:|---:|
| 1 | 3090 / 3240 | 400 | 85.61 / 270.66 | 400 |
| 2 | 5070 / 5170 | **394 (failed)** | 158.96 / 279 | 400 |
| 3 | 3110 / 3740 | 400 | 20.97 / 86.15 | 400 |
| 4 | 3120 / 3190 | 400 | 24.09 / 47.78 | 400 |
| 5 | 3090 / 3150 | 400 | 30.72 / 124.69 | 400 |

| Median across runs (min–max) | Burst 4/5 passed | Paced 5/5 passed |
|---|---:|---:|
| Booking p95 (ms) | 3110 (3090–5070) | 30.72 (20.97–158.96) |
| Booking p99 (ms) | 3240 (3150–5170) | 124.69 (47.78–279) |
| All HTTP requests/s including setup and idle time | 15.297 (15.100–15.310) | 13.809 (13.799–13.813) |

All ten runs confirmed 100 and passed SQL checks for capacity, duplicate active
entries and missing outbox events. Nine had 0/2501 failed HTTP attempts and
500 matching deliveries. Burst 2 had 11/2498 failed attempts (0.44%), including
one failed login and five rejected bookings (three 400, two 403). Six residents
had no booking. The count gate stopped the run before inbox verification.
The API logged pool acquisition timeouts during setup. The tagged client could
continue with missing setup data. These observations cannot explain each error.
The newer client stops the affected iteration and logs the failed step and request ID.

Each run used 500 k6 virtual users, one iteration each, with a 160-second
preparation window. Burst writes shared one start time. Paced writes targeted
10/s for 10 s, 25/s for 6 s and 50/s for 5 s. Median step p95s were 71.97,
26.25 and 29.23 ms respectively. Later writes mostly joined the queue.
These short tests cannot establish sustained throughput or production capacity.

**Setup.** Clean benchmark-v1 worktree at 9961fe582adb5fee65a628145de382a105bd5111.
The backend artifact came from 04080bd with identical backend sources.
Linux x86-64, rootless Docker, PostgreSQL 17, two API replicas and one worker
on CPUs 0–2, k6 on CPU 4. These processes shared a four-CPU quota and 32 GiB
limit. Other work overlapped some trials including the failed run. CPU affinity
does not reserve CPU time. Per-container utilization was not captured.

### Repeat the series

Use a Linux host with glibc, taskset, cgroup v2 and those CPU IDs available.
From current main, build in a separate checkout. Allow about an hour.
The series prints a temporary results directory. Keep raw logs private.
Both commands that evaluate trials exit nonzero if any trial fails.

~~~bash
git worktree add --detach ../dose-bench benchmark-v1
(
  set -e
  cd ../dose-bench
  (cd backend && ./mvnw clean verify)
  (cd frontend && npm ci && npm run check && npm run build)
  scripts/benchmark-series.sh
)
# Back on main, substitute the printed results path
node scripts/benchmark-report.mjs /path/to/results
~~~

The manual GitHub workflow **Reproduce benchmark v1** checks out the pinned
tag revision and runs one unpinned burst. It also requires booking p95 below
500 ms. That experimental check would fail all five local bursts. It runs
separately from pull request verification.

### Separate check of the updated client

At 96c4c9a, one local `scripts/race.sh 500` run without CPU pinning returned
100 confirmed, 400 waiting and 500 matching deliveries. SQL integrity passed.
There were 0/2501 failed HTTP attempts, 15.292 total HTTP requests/s including
setup and a booking p95/p99 of 3.30/3.37 s. This run exercises the new setup
checks. It does not establish that the earlier failure was fixed.

## Earlier experiments

Unless a revision is specified, measurements are from the uncommitted DoseRelay working tree based on
577c735. That commit alone does not contain the code. No external systems were
load tested. Changes during development and other processes sharing the host
make these observations unsuitable for a production capacity or uptime claim.

### Reproduce individual scenarios

Build both projects as in README. Use the Docker daemon on an authorized local
machine. The runner creates a new randomly named project with its own database,
two API containers, one worker, Nginx and k6. It needs ports 16435 and 13001.
It removes its own test volume on exit. Run one at a time.

```bash
scripts/race.sh 100
scripts/race.sh 500
WRITE_STEPS=1 scripts/race.sh 500
WRITE_FAILOVER=1 scripts/race.sh 100
RECOVERY=1 COMPARE=1 scripts/race.sh 100
REVERSE=1 COMPARE=1 scripts/race.sh 100
scripts/failed-release.sh
```

The last command needs the normal local stack on port 3000. It runs an isolated
candidate without networking and checks the incumbent before and after.
Use scripts/e2e.sh for a real database restart and backend ./mvnw clean verify
for transactional races including 20 concurrent requests with one key.

## HTTP allocation

Linux amd64, shared host cgroup quota 4 CPUs and 32 GiB, Docker 29, Java 21,
PostgreSQL 17 Alpine default settings, five JDBC connections per API, synthetic
500-account seed, k6 1.5.0. Compose requested 768 MiB per API and 512 MiB for
the worker. Rootless Docker reported shared memory so per-container limits and
usage could not be verified. During 141 seconds overlapping the 500-user run,
the entire cgroup averaged 1.46 CPU cores and peaked at 16.62 GiB including
cache and concurrent work. This is not an application-only resource measurement.

Each virtual user logged in first, then waited for a shared start time. One
booking per user went directly to the API service via Docker DNS. These bursts
exclude the Nginx login limit. Exact balancing by replica was not instrumented.
The first two runs shared a lab database on separate drives. The third ran in a
fresh project after removing a repeated capacity count. The preparation delay
was 35 seconds for 100 users and 120 seconds for 500 (runner default now 160).
Whole-run throughput includes authentication, reads and idle time.

| VUs / seats | Confirmed / waiting | Booking p95 / p99 | Failed HTTP / total | Total HTTP/s | Elapsed |
|---|---|---|---|---|---|
| 100 / 1 | 1 / 99 | 819.41 / 836.47 ms | 0 / 501 | 13.95 | 35.9 s |
| 500 / 100 | 100 / 400 | 2160 / 2180 ms | 0 / 2501 | 20.46 | 122.3 s |
| 100 / 1 repeat | 1 / 99 | 2520 / 2560 ms | 0 / 501 | 13.31 | 37.6 s |

All 700 booking responses were 201. Fixed per-VU runs completed every iteration.
SQL integrity checks found no over-capacity drives, duplicate active residents or
history records missing their event. The first 600 entries produced 600 inbox rows.
The later run overlapped other work. It gives no evidence of a speedup. A p95
goal of 500 ms is unproven for booking at sustained low load and was missed in
these bursts. Do not infer peak booking throughput from whole-run HTTP/s.

## Contention

During the 500-user burst, pg_stat_activity samples roughly half a second apart
showed as many as nine lock waiters. In separate paired experiments 100 residents
booked one drive of capacity 100 and ten drives of capacity 10. Each arm had a
common start barrier, with 12 seconds between arms. Both runs completed all
200 bookings and had 0 failed HTTP requests out of 500 including setup.

| Order | Single drive p95 / p99 | Ten drives p95 / p99 |
|---|---|---|
| Single first | 1050 / 1060 ms | 283.80 / 287.56 ms |
| Ten first | 416.24 / 419.64 ms | 238.79 / 242.89 ms |

The direction agrees with serialization per drive. Two runs cannot separate all
JVM warmup, CPU and session effects. Preserve FIFO and measure SQL round trips
under the drive lock before considering finer-grained inventory.

## Controlled incidents

**Pool exhaustion.** A 500-caller service test intermittently failed after
2003 ms waiting for Hikari. All five connections were occupied and 36 callers
were waiting in that sample. A waiting writer still occupies a connection.
Booking now retries transient failures up to three attempts with jitter outside
the transaction using the original key. The unchanged campaign assertions passed
on repeat. A sustained overload can still yield 503. Next measure pool acquisition
time separately from lock wait before tuning limits.

**Worker interruption.** Stopped the worker, cancelled a confirmed seat and
observed two pending events (cancellation and promotion). Restart to zero backlog
took 10.842 s including container startup and polling. Inbox delivery resumed.
A separate integration test reclaims an abandoned lease and deduplicates delivery.

**One API stopped.** Through Nginx, one synthetic session requested drive listings
at 10, then 25, then 50 arrivals/s over 65 seconds. One replica stopped during the
ramp, remained stopped for about 15 seconds, and became healthy 11.369 s after
restart. All 1824 listing checks passed, zero dropped iterations, 0 failures in
1826 HTTP requests including login, 27.91 HTTP/s. Overall p95 135.38 ms and p99
367.76 ms. This exercised reads. Booking writes during failover remain untested.

**Database and release failure.** Playwright stopped the isolated database.
Liveness stayed 200, readiness returned 503, the UI displayed the outage and
retry recovered after restart. Recovery time was not separately recorded.
An isolated candidate with an unreachable database exited at startup after
9.546 s. The old target was ready before and after. This checks startup gating.
A real deployment rollback remains unverified.

## Repeat on d99d162

After separating migration and runtime credentials, the original race script
ran against two API replicas with five JDBC connections each on PostgreSQL 17
(max_connections 100, shared_buffers 128 MiB). These results predate Spring Boot 4.

| Command | HTTP 201 | Confirmed / waiting | Failed requests | Booking p95 / p99 | Overall HTTP/s |
|---|---|---|---|---|---|
| scripts/race.sh 100 | 100 | 1 / 99 | 0 / 501 | 1.50 / 1.50 s | 13.68 |
| scripts/race.sh 500 | 500 | 100 / 400 | 0 / 2501 | 2.85 / 2.92 s | 15.33 |

Both fixed-size bursts completed every iteration and passed integrity checks.
The 35 s and 160 s preparation windows dominate the 36.6 s and 163.1 s runs.
During the larger run the database insertion timestamps spanned 2.183 seconds
and samples showed eight concurrent lock waiters. The shared cgroup averaged
2.61 cores over a 183 s sampling window with concurrent testing and scanner
downloads. Its peak of 32 GiB included filesystem cache. The test database was
discarded before the entire delivery backlog was observed to drain. Do not use
these measurements to claim improvements over the earlier runs.


## Booking writes during failover

WRITE_FAILOVER=1 uses the one-seat scenario in a disposable stack. Each resident
logs in through the internal API before the timer starts. The timed phase sends
100 writes through Nginx at 10 scheduled writes per second. After at least 20
database commits the runner asks Docker to stop one replica. It verifies that the
stop finished before the last write. This simulates graceful termination, not an
abrupt process kill. The client retries a lost response or server error once with
the same idempotency key. The zero HTTP failure threshold still counts failed
initial attempts. Client latency includes any retry and backoff.

All race runs now verify the committed entry count and wait up to 60 polling
iterations for inbox deliveries before tearing down the disposable database.

### Incident · Stalled writes after losing a replica

Two local Spring Boot 4.2.1 replicas, five connections each, one worker and one
seat. Both runs used 100 synthetic residents. The original application revision
was 7bf4af9 plus the new test harness. The fix and this experiment are committed
together. The expectation was that requests would reach the healthy target without
a user-visible failure.

| Observation | Original proxy | 300 ms upstream connection timeout |
|---|---:|---:|
| Committed when replica stopped | 28 | 25 |
| Failed HTTP attempts including setup | 15 / 516 | 0 / 501 |
| Booking p95 | about 60 s | 132.74 ms |
| Booking p99 | about 60 s | 310.02 ms |
| Total HTTP/s including login and idle barrier | 5.11 | 11.02 |
| Final confirmed / waiting responses | 1 / 99 | 1 / 99 |

Initially 85 operations committed promptly. Connections to the removed upstream
stalled while its old address was still in use. Nginx recorded client disconnects
(499). Fifteen k6 requests timed out at 60 seconds. A bounded retry with the same
key recovered the responses but the zero-error gate correctly failed.

Set proxy_connect_timeout to 300 ms and limit attempts to two. Nginx can choose
another target on a connection failure. It cannot replay a POST already sent to
the backend. The revised k6 client also uses the UI's stricter 15-second timeout.
The rerun logged upstream connection timeouts but no client failures or retries.
All 100 bookings completed, SQL invariants passed and all 100 inbox records arrived.
This threshold is for the local Docker network. Retest it for other networks.
This was one graceful shutdown during paced traffic, not a production SLA or a
repeat of the simultaneous 500-user burst.

## Booking admission under a 500-resident burst

Same local two-API setup as above, Spring Boot 4.2.1, one drive with 100 seats,
160-second preparation barrier, no booking retries by k6. One run per version.
The second run used 443d3fc plus the semaphore change in Allocation.java.
Sampled pg_stat_activity for Lock waits across the disposable database every
400 ms. Peaks between samples may be higher.

| Metric | 443d3fc | Three booking permits per API |
|---|---:|---:|
| Booking successes | 498/500 | 500/500 |
| Confirmed / waiting in SQL | 100 / 398 | 100 / 400 |
| Failed HTTP attempts including setup | 2/2501 | 0/2501 |
| All HTTP requests/s including barrier | 15.26 | 15.33 |
| Booking p95 / p99 | 3.49 / 3.62 s | 2.92 / 3.03 s |
| Peak sampled lock waiters | 9 | 5 |

Both passed capacity and uniqueness checks. The first failed the strict request
and row-count checks. Exact failure statuses were unavailable. Pool pressure
was a hypothesis. The second passed all checks including 500 inbox rows. The
burst missed the 500 ms latency target. Repeat before generalizing.

WRITE_STEPS uses fresh authenticated residents on the same drive. It schedules
100 writes over 10 seconds, 150 over 6 and 250 over 5, with no client retries.
Check start lag alongside latency. These short steps measure a changing mix
of confirmations and waitlist writes. They cannot establish sustained capacity.

### Paced writes on the 061d919 code

Two local APIs, same database and limits as the burst. The 500 sessions were
ready before the 160-second barrier. All 500 scheduled writes returned 201,
no dropped iterations, zero failed HTTP requests out of 2,501. Whole-run
throughput was 13.81 HTTP requests/s including login and idle time. The first
and last database creation timestamps spanned 20.863 seconds, about 24 writes/s
across the combined steps. These intervals use different denominators.

| Scheduled writes/s | Count | Booking p95 | Booking p99 | Start lag p95 |
|---:|---:|---:|---:|---:|
| 10 | 100 | 27.13 ms | 123.30 ms | 1 ms |
| 25 | 150 | 19.01 ms | 30.58 ms | 1 ms |
| 50 | 250 | 111.13 ms | 198.97 ms | 4 ms |

Combined booking p95 was 62.97 ms and p99 was 166.32 ms. SQL reported 100
confirmed and 400 waiting. Integrity checks passed. All 500 initial audit
events matched an inbox row for the correct resident. Sampling every 400 ms
observed at most one database lock waiter. Shared cgroup cpu.stat and
memory.current sampled about once per second during writes and delivery
showed 20% average use of the four-CPU quota and a peak of 19.32 GiB including
cache and unrelated processes. These are whole-environment measurements.

## Staff summary query at 20,000 waiters

On PostgreSQL 17 Alpine, compare the old and new page SQL with
`scripts/staff-benchmark.sh adf3ae7` and `scripts/staff-benchmark.sh dfcabd3`.
Each invocation creates a separate network-isolated database, loads three
synthetic drives in order and runs VACUUM ANALYZE before each plan. These
fixtures isolate ranking cost and omit the occupied seat. Each value is one
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF) execution as the API role.

| Waiting rows | Old full query (ms) | New first page + lookahead (ms) |
|---:|---:|---:|
| 500 | 13.662 | 0.845 |
| 5,000 | 957.489 | 4.184 |
| 20,000 | 13,788.805 | 21.033 |

At 20,000 the old index-only scan averaged 10,000 rows across 20,000 loops.
The new WindowAgg had one loop over 20,000 rows. No new index was needed.
The new query returns 101 rows instead of 20,000. This comparison excludes
ownership, grouped totals, serialization, network and concurrent traffic.
The old query time also exceeds the app's configured JDBC socket timeout.

## Idle worker discovery

Run `scripts/sweep-benchmark.sh` with PostgreSQL 17 and Git history through
9961fe5. The old combined predicate and b7c9e97 UNION query ran once each
in that order. One drive had 28,000 waiters before cutoff, no due offers,
and the remainder cancelled. These isolate lookup cost, excluding delivery.

| Total entries | Old query | Separate offer and cutoff lookups |
|---:|---:|---:|
| 85,000 | 9.824 ms | 0.054 ms |
| 200,000 | 8.672 ms | 0.051 ms |

The new lookup can skip waiting entries when no drive is due. Existing
allocation_count and due_offer indexes suffice for this case. This says
nothing about mass expiry time or multiple busy drives.
