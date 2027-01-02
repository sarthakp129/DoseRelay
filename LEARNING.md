# How DoseRelay works

## Start with one request

Imagine one seat and two residents, A and B. A sees a free seat. So does B.
Both screens can be correct when they load. Only the database can decide which
request actually gets the seat. A disabled button helps one browser, but two
people can still press their own buttons together.

```mermaid
sequenceDiagram
 participant R as React
 participant N as Nginx
 participant J as Express API
 participant P as PostgreSQL
 R->>N: POST /api/v1/entries with session, CSRF and key
 N->>J: Forward to a replica
 J->>P: Claim key and lock drive
 J->>P: Expire offers and reserve places in FIFO order
 J->>P: Insert entry, audit, outbox and result
 P-->>J: Commit
 J-->>R: 201 with entry ID and original state
```

React in frontend/src/main.tsx renders state. TypeScript checks shapes during
development. Vite builds browser files, Tailwind supplies layout utilities and
Nginx serves them in Compose. A single browser origin avoids cross-site cookies.
The small client in client.ts sends a CSRF token with writes. It gets the token
from the server, which also checks a session cookie inaccessible to page scripts.
The API compares a supplied password against a BCrypt hash. Express
stores sessions in PostgreSQL so replica B understands a login made through A.

Read server/src/auth.ts, app.ts and allocation.ts. Follow the entry
ID from the HTTP response to the migration in V3. See sql.ts for the exact statements.
The pg pool lends a small number of database connections to many requests. When they
are all busy, another caller waits. Too many connections can overload PostgreSQL.

## One lock, three outcomes

PostgreSQL holds a row lock until commit or rollback. A second writer to the
same drive waits. Its next query under READ COMMITTED sees the first commit.
A process-local lock would protect only one process. Different drive rows
can progress independently. The trade-off is visible in BENCHMARKS.md.

Each API has five general connections and three booking connections.
A hot drive can fill the booking pool without taking every session connection.
After three seconds waiting for a connection, callers can receive a 503.
Reusing the key protects a retry. Two API replicas can use 16 connections
between them, plus five for the worker. Check database limits before scaling.

Node runs JavaScript callbacks on an event loop. While one request awaits a
PostgreSQL reply, another can run. That also means two bookings can overlap
even in a single process. Awaiting a query does not protect a seat. Each
transaction holds one client until commit or rollback. BCrypt uses asynchronous
native work to keep password checks off the event loop.

This limit can slow unrelated drives too. The database lock still protects
capacity across all replicas. FIFO begins at database queue admission.

1. A commits CONFIRMED. B now sees zero free seats and commits WAITING.
2. A cancels. The service changes B to OFFERED before releasing the drive lock.
   C cannot take that reserved seat. The queue number records admission order.
3. If B accepts before the database deadline, the reservation becomes CONFIRMED.
   If B declines or times out, C can receive an offer. The browser countdown is
   only a guide. In a race, a second writer rechecks the committed state.

PostgreSQL clock_timestamp() samples time when the statement runs. now() stays
fixed at transaction start. A transaction might spend seconds waiting for a lock.
Checking a stale time could incorrectly accept a late response.

## What if the response gets lost?

The browser stores a UUID per pending request. The server records that key,
resident, drive and original result in the same commit. Retrying returns the
original result even if the entry has since changed. Read current appointments
for current state. Changing the drive while reusing the key gives HTTP 409.
A different key still cannot create another active row because a partial unique
index covers just the active states.

## What if delivery fails?

The audit trigger records an outbox event with the state change. The worker
claims an event for a limited time. It sends an ID outside the booking transaction.
Local mode delivers directly to PostgreSQL. In SQS mode a crash after sending
can cause a second send. The inbox primary key accepts that ID only once. A
consumer acknowledges after the insert. This is at-least-once delivery with
deduplication. Inspect failed events after the attempt limit. The SQS dead-letter
queue handles repeatedly unacknowledged messages, a separate failure path.

## What to observe

- `docker compose --profile app ps` shows running processes and probe state.
- `docker compose exec db psql -U doserelay` opens the local database. Try
  `SELECT state,count(*) FROM appointment_entries GROUP BY state;`.
- The migrate container runs versioned SQL before the API starts. It exits after
  provisioning credentials. Think of the owner as the person allowed to build
  the clinic, while a receptionist can update bookings without redesigning it.
  Tests check that the worker cannot read session or account rows.
  The migration runner checks recorded digests. Add a new migration for schema changes.
  Editing an applied migration breaks its checksum and reproducibility.
- A failed readiness probe stops a load balancer sending new work to a replica.
  Liveness is narrower. Restarting every healthy API during a database outage
  can create a reconnect storm. Compose itself does not route based on ongoing
  health checks. Nginx uses DNS and upstream failures.
- Prometheus scrapes counters and gauges. Grafana queries them. Sum request
  counters across replicas. Take a maximum for shared database counts because
  each replica observes the same rows. A p95 of 800 ms means roughly 95% of
  observations finished within 800 ms. It says little about the slowest 5%.

An SLI is a measured indicator such as successful eligible requests divided by
eligible requests. An SLO sets a target and time window. A hypothetical 99.9%
monthly success goal allows a 0.1% error budget. An SLA is an external promise.
DoseRelay has no SLA. MTTR averages recovery times over incidents. RTO is the
desired maximum downtime and RPO the acceptable amount of lost data. A single
restart time cannot prove any of these targets.

## Delivery and interview practice

The CI workflow rebuilds, tests, validates Terraform, creates a container and
scans it. A separately approved job can use a short-lived GitHub OIDC identity
to publish to ECR and request an ECS rollout. Terraform describes the surrounding
network, database, permissions and queue. See DEPLOYMENT.md before any cloud work.

1. Why can a retry return CONFIRMED while history says CANCELLED?
2. How would skipping a locked waiter change fairness? Why can the outbox skip one?
3. Why did the five-connection pool time out during a test? Would ten connections
   make two writers on the same drive execute simultaneously?
4. What evidence distinguishes low latency from correct allocation?
5. How can the application keep accepting bookings while the worker is stopped?
6. Why can reverting a container image fail to undo a database migration?

## Three-minute portfolio demo

1. Open two browser profiles. Log in as resident1 and resident2. Have both look
   at Willow before either books. Explain why the visible count is a snapshot.
2. Book in both profiles. Show the confirmed reference and the waiting position.
   Cancel the confirmed place and refresh the other profile. Show the deadline,
   accept, and open the inbox. Explain the difference between an offer and a seat.
3. Switch to Grafana. Point to actual confirmed, waiting, pending and recovered
   counts. Explain why the charts lag by one or two scrape intervals.
4. Show the k6 table and integrity query in BENCHMARKS. Mention the slow hot drive
   and the earlier pool timeout. Describe what you would measure next. State that
   AWS deployment is pending.

Evidence-backed resume wording, after you can explain and reproduce the results

- Built a TypeScript and PostgreSQL booking system using drive-level locks, replay keys
  and a transactional outbox. Local k6 tests allocated 100 seats across 500
  synthetic callers with 400 waitlisted and zero detected capacity violations.
- Tested two API replicas behind Nginx. Completed 1,824 local drive searches with
  no failed checks while stopping and restarting one replica.

These are local test results. Never describe them as production usage.

## When a dashboard needs attention

Prometheus evaluates monitoring/alerts.yml every 15 seconds. A condition must
remain true for its configured duration to fire. Run scripts/check-alerts.sh
to simulate an outage and recovery. The live rules are visible on port 9090
under Alerts. No external notification service is configured.

| Alert | First investigation |
|---|---|
| NoDoseRelayScrapes | Check Prometheus targets, operator credentials, readiness and database health |
| DeliveryBlocked | Inspect exhausted events and the inbox before considering replay |
| DeliveryBehind | Check worker logs and queue access. A long delay can consume the offer window |
| WorkerSweepStalled | Check worker logs and database access. No recent successful expiry check can delay redistribution even when the inbox queue is empty |
| DatabasePoolPressure | Compare database waiters and drive contention before increasing pool size |

The database-backed counters are reported by every API replica. Using max
avoids counting the same queue twice. A missing scrape can also mean that a
password changed. Test the service before declaring an outage.

## Why a staff refresh became expensive

For three waiting residents the old query counted 1 + 2 + 3 rows. For 20,000
that becomes 200,010,000 visits. An index helps locate each range but still
has to count the rows. The window function numbers each state partition in
queue order once. Filtering the reference before ranking would incorrectly
show a lone search result as number one. Read the WindowAgg and loops fields
in the plans from scripts/staff-benchmark.sh. Can you explain why the counts
and page share a repeatable-read snapshot but a later page can show changes?

## Shared login limits

One in-memory counter on each API would let the same user get twice the
attempts with two replicas. An atomic PostgreSQL upsert increments one shared
counter before bcrypt. Test the boundary with alternating replicas. A fixed
window permits a burst at reset. A shared NAT can group different users.
Role checks remain necessary even when the three account groups use distinct
passwords. Request IDs correlate log lines, and never authorize requests.

## Two writers and one free seat

A deferred trigger sees the final transaction state. Two independent checks
could both count one seat unless writers serialize. The trigger takes the
parent lock first. Its next query can see the previous writer's commit at
READ COMMITTED. This backstop adds cost to occupied writes. Test it against
the direct two-writer race. Why does an invariant check alone fail to enforce
waitlist order?

## Delivery failures and replay retention

A claim means one worker took a lease. A failure means that worker observed
an exception during the delivery attempt. Only failures consume the retry
budget. If a crash occurs after the send but before the database update,
another worker can send again. Inbox uniqueness still matters. After eight
failures inspect queue access and history before an operator requests replay.
The requeue record stores the operator, event and prior failures. One click
cannot requeue an already-recovered event.

A booking key is replayable for seven days. Cleanup deletes at most 1,000
expired keys each minute. After seven days look up current history before
retrying. The same request could create a new entry after cancellation and
key cleanup. Booking history itself is retained.

## Local reliability objectives

For a rolling 28-day experiment aim for at least 99% of booking POSTs without
a 5xx response and p95 below one second. Keep the 500 ms initial-load goal
as a separate experiment. The five-minute alert windows require 100 requests
and one minute of sustained breach. These alerts signal short-term trouble.
They do not demonstrate a 28-day result. A 1% error budget permits 100 server
errors per 10,000 attempts. Inspect pool acquisition and lock waiters before
tuning concurrency. External alert routing is still pending.

## Following one failed request

Find the response X-Request-ID, match it to requestId in the problem body,
then look for that value in application logs. The server accepts bounded
safe incoming IDs for correlation. These IDs can be reused by clients and
are unsuitable for authentication. Express error middleware handles route errors
and CSRF failures. Vitest reports Node coverage. JaCoCo covers the reference
JVM. Browser journeys start separate applications and do not increase that
report's percentages.

## Accessible interactions

The selected tab is the keyboard entry point. Arrow keys move and select.
Home and End reach the edges. The countdown updates visually each second,
but the live region changes only at meaningful boundaries. The database
still decides whether an offer is valid. The service panel has its own
five-second client timeout and a retry button.

DR- plus eight hexadecimal characters is a search hint. It is possible for
two bookings to share that prefix. The full UUID remains visible and is the
only identifier sent to check-in. The server still verifies clinic scope.
Try tab navigation without a mouse and verify each short reference against
the full entry. Automated axe checks cannot establish full WCAG compliance.

## Why the cloud lab is optional

Running two local APIs is enough to show why an in-memory lock cannot guard a shared
seat. An AWS lab would test different questions. Can a replacement task reach
the private database? Can it read only its own secrets? Does the alarm arrive
if expiry stops? Static Terraform checks cannot answer these.

A state file maps a resource in code to the remote resource ID. Keep it outside
the demo stack so deleting the demo cannot wipe the mapping. S3 versioning
helps recover a previous state file, and locking prevents concurrent writers.
The budget alert is an early warning. It does not stop charges.

## Explain the failed burst

Start with a blank page and draw three numbers from the second burst in
[BENCHMARKS.md](BENCHMARKS.md). There were 500 residents, 100 confirmations
and 394 waiting entries. Where did the other six go?

One login failed and five booking requests were rejected. The database
checks only see committed rows. They can detect a drive with 101 occupied
seats, but they cannot tell you that someone never reached the booking
service. That is why the test also checks HTTP results and total rows.

Try explaining this out loud with the code closed. Then open tests/load/race.js
and follow one user from CSRF token to login, drive lookup and booking. If a
lookup fails, why is it useful to stop there? Which request ID would you use
to find the cause? A connection timeout is a clue. To test it, compare pool
waits and CPU throttling during setup across repeated runs with one variable
changed at a time.

## Why a platform admin is separate from an operator

An admin decides which hospital a staff member represents. The operator answers questions like “is the notification queue stuck?” Neither needs permission to book or check in residents. Follow a staff creation from frontend/src/Admin.tsx through the ADMIN router in server/src/app.ts to administration.ts and the restricted create_member function in server/sql/V10__administration.sql. The browser never chooses a privileged role.

Try signing in as a staff member in one browser profile. From another profile, reassign that login to a second hospital as admin. Refresh the staff page. The old session carries an earlier revision and the API requires a new login. Merely disabling and re-enabling an account must not revive a copied session cookie.

Interview exercise — draw the two possible outcomes when an administrator deactivates a hospital at the same time a staff member publishes its first future drive. Explain why checking the drive count before obtaining the clinic lock could leave a published drive at an inactive hospital.
