# Architecture

## Running locally

```mermaid
flowchart LR
 Browser[React browser] --> N[Nginx]
 N --> A[Express API replicas]
 A --> P[(PostgreSQL)]
 W[Worker] --> P
 P -. outbox .-> W
 W --> L[Local inbox adapter]
 L --> P
 G[Grafana] --> M[Prometheus]
 M --> A
```

One TypeScript codebase runs HTTP and worker entry points as independent processes.
This keeps allocation and notification intent in one atomic database transaction.
A separate booking microservice would introduce distributed coordination. Redis
would duplicate authoritative inventory. Neither is needed for this workload.

In server/src, auth.ts verifies BCrypt credentials with Prisma account lookups.
Express sessions live in PostgreSQL. app.ts handles routes, directory.ts reads
pages, allocation.ts manages transactions and sql.ts contains bound SQL.
worker.ts schedules expiry and delivery. Pino includes request IDs and
metrics.ts serves real counters, histograms and database aggregates.
No session affinity is required. Worker processes share the database, without HTTP.

## Storage

```mermaid
erDiagram
  accounts ||--o{ admin_history : administers
  clinics o|--o{ accounts : assigns
  clinics ||--o{ vaccination_drives : hosts
  vaccination_drives ||--o{ appointment_entries : receives
  accounts ||--o{ appointment_entries : books
  accounts ||--o{ idempotency_requests : claims
  appointment_entries ||--o{ idempotency_requests : returns
  appointment_entries ||--|{ appointment_history : records
  appointment_history ||--o| outbox_events : emits
  outbox_events ||--o| notification_inbox : delivers
  accounts ||--o{ notification_inbox : reads
```

The versioned SQL lives in backend/src/main/resources/db/migration and server/sql.
V1 creates clinics and an index for district/location equality. Current substring
search can still scan. V2 retains the reference Spring Session tables. V9 adds node_session for Express. V3 defines allocation and
notifications. V4 creates restricted API and worker logins on a dedicated cluster.
Only the one-shot migration process receives the owner password. The PostgreSQL
driver provisions separate SCRAM credentials. The worker cannot read accounts or
sessions, and the API cannot mark events published. A fixed-search-path definer
function locks the drive without granting the worker permission to edit it.

V5 seeds a singleton worker_heartbeat row. The worker updates last_seen with
database time after an error-free expiration sweep, at most once per ten seconds.
The API can read that timestamp but cannot write it. The Node Prometheus client reports its age
in seconds, or -1 before the first success. A shared row detects a complete sweep
outage. It cannot identify a single failed replica or verify queue delivery.
The audit trigger also runs with definer rights, so neither runtime can edit history. UUID keys identify rows, timestamps use timestamptz, and clinic
schedule filters use Asia/Kolkata. accounts has one optional clinic, required for
staff. A drive references one clinic. Calendar queries use (clinic_id,starts_at).
The partial unique index single_active includes WAITING, OFFERED, CONFIRMED and
CHECKED_IN. allocation_count supports queue and occupancy scans. Partial indexes
on offer expiry and pending work avoid scanning most historical rows but increase
write cost. A unique resident and request key protects retries. Each history ID
is also the corresponding outbox ID and the inbox deduplication key.

## HTTP routes under /api/v1

| Access | Request | Result |
|---|---|---|
| Public | GET /csrf | JSON token for X-CSRF-TOKEN |
| Guest with CSRF | POST /residents with username and password | 201 resident ID, no role or hospital fields |
| Admin | GET /admin/summary | Active account and hospital counts plus booking totals |
| Admin | GET /admin/hospitals, /admin/accounts, /admin/history | Search with q and cursor, up to 20 items and next |
| Admin | POST /admin/hospitals, PUT /admin/hospitals/{id} | Create (201) with code or edit (200) without changing the code |
| Admin | PATCH /admin/hospitals/{id}/status with active | 204 or 409 for a conflicting state or upcoming published drive |
| Admin | POST /admin/staff with username, password, code | 201 on assignment to an active hospital |
| Admin | PATCH /admin/accounts/{id} | 204 for active (boolean) or staff reassignment by hospital code, 409 if blocked |
| Demo account | POST /session with form username and password, DELETE /session | 204, session cookie on login |
| Authenticated | GET /me | ID, login, role and assigned clinic |
| Resident or staff | GET /clinics?q= and /drives?q=&date=YYYY-MM-DD | Paged matches, staff drives scoped to assignment |
| Staff | POST /drives with capacity, opens, cutoff, start as offset times | 201 draft ID, 1–10000 places and opens < cutoff ≤ start |
| Staff | POST /drives/{id}/publish, GET /drives/{id}/summary | 204 on publish, summary lists scoped entries |
| Resident | POST /entries with UUID Idempotency-Key and JSON driveId | 201 original ID and state |
| Owner | POST /entries/{id}/cancel, /accept or /decline | Updated state |
| Resident | GET /me/entries, GET /me/inbox | Entries including past ones, paged inbox messages |
| Staff | POST /check-ins with JSON entryId | Only confirmed entries from own clinic after start |
| Operator | GET /ops/summary and /ops/prometheus | Aggregate data and metrics. Scrapes also accept operator Basic auth |
| Public | GET /ops/health, /ops/health/readiness, /ops/health/liveness | Aggregate health, traffic eligibility and process health |

Use a fresh CSRF token after login. The booking payload is one UUID, so comparing
drive IDs is sufficient for the current request model. Unauthorized access returns
401 or 403. Ownership checks can return 404. Invalid transitions and changed keys
return 409. Closed windows return 422. Transient database failures can return 503.
Application error responses use application/problem+json with status, title and requestId. Match the X-Request-ID response header to local logs. Proxy errors can differ. Operators can GET /v3/api-docs or open /docs/ for Swagger UI. The specification is maintained in server/src/spec.ts. See frontend/tests/journey.spec.ts for contract checks.

Staff summary now returns {items,total,counts,nextCursor}. Deploy the UI and API together. Supply size (1–500, default 100), an optional cursor from the previous page and ref for UUID substring search. Positions and six state counts cover the full authorized drive. Each request uses one consistent snapshot. Pages run newest queue number first.

### Administration boundaries

V10 stores hospital details on clinics. Name, region (state), district, location, address, six-digit pin and kind are required on the admin form. The code is immutable. Existing clinics receive generated codes and can fill in missing metadata when edited. Residents can browse active hospitals even before a drive is published. GET /drives accepts clinicId for an exact hospital filter.

Only the one-shot migration can bootstrap ADMIN. POST /residents accepts only a username and password. Registration is limited to ten valid-format requests per minute per immediate peer, shared by clients behind the same proxy. Use aliases of 4–32 ASCII letters, digits, hyphens or underscores starting with a letter. BCrypt input is at least 12 characters and at most 72 bytes. Duplicate aliases and hospital codes return 409. Every write requires CSRF.

Express checks current role, active status and session revision on each request. The API can invoke restricted account functions but cannot insert accounts directly or change password hashes. Reassignment and status changes bump the revision. Account changes, hospital changes and their administrative audit records share one transaction. Audit rows contain actor, action, a subject label and time, never passwords. The UI lists only staff and resident accounts. Admins cannot assume operator access or edit bookings.

Publishing takes a shared clinic row lock. Deactivation holds an exclusive lock before checking future published drives in a fresh statement. Either a publish wins and the deactivation fails or the hospital closes and publication fails. Drafts and history remain. Inactive hospitals cannot acquire new staff or drives. Staff can still manage past check-ins. A resident with upcoming WAITING, OFFERED or CONFIRMED entries cannot be disabled. Membership checks take a shared account lock during booking, staff publication, drive creation and check-in.

## Allocation and fairness

```mermaid
sequenceDiagram
 participant A as API or expiry worker
 participant DB as PostgreSQL
 A->>DB: Claim key if booking, lock published drive
 A->>DB: Expire overdue offers and waiters past cutoff
 A->>DB: Promote earliest eligible waiters into free seats
 A->>DB: Apply validated resident or staff change
 opt Cancel or decline
   A->>DB: Reserve freed seat for next waiter
 end
 DB->>DB: Trigger history and outbox on each state change
 A->>DB: Save booking result if applicable, commit
```

Every capacity writer locks the parent drive first, then reads the entries in new
READ COMMITTED statements. The idempotency claim precedes this lock. Its drive UUID
is intentionally not a foreign key to avoid taking a parent key-share lock before
the exclusive lock. A missing drive rolls back the claim. All entry changes in
the service use a single drive per transaction. V7 also checks occupied seats at commit for direct inserts, state changes
and capacity reductions. The trigger takes a parent NO KEY UPDATE lock then
counts in a fresh READ COMMITTED statement. It rejects other isolation levels
for these writes. FIFO still requires the service protocol. Verify with tests/load/integrity.sql.

FIFO means the lowest immutable queue_no among eligible WAITING entries.
It reflects database admission order, not button-click time. Cancellation and
decline promote before commit. New callers see pending offers as occupied seats.
PostgreSQL enforces opens_at ≤ current time < cutoff_at. An offer ends at the
earlier of the configured duration or cutoff. Expired acceptance fails even when
the worker is down. Sweep or the next successful allocation reconciles stale rows.
The default worker interval is one second. Rebooking after a terminal state uses a
new key. Checked-in residents keep their places. Booking retries transient failures
in fresh transactions up to three attempts with jitter. If the very first writer pool checkout times out in its queue, retry once with jitter before returning 503 on another timeout. The per-checkout limit remains three seconds. This can increase end-to-end latency under load. Other mutations return
errors to the caller. Refresh before reissuing an ambiguous cancellation.

```mermaid
stateDiagram-v2
  [*] --> WAITING : full or earlier waiters
  [*] --> CONFIRMED : free after promotions
  WAITING --> OFFERED : FIFO reservation
  WAITING --> CANCELLED : withdraw
  WAITING --> EXPIRED : cutoff
  OFFERED --> CONFIRMED : accept in time
  OFFERED --> CANCELLED : decline or withdraw
  OFFERED --> EXPIRED : deadline
  CONFIRMED --> CANCELLED : cancel
  CONFIRMED --> CHECKED_IN : assigned staff
  CHECKED_IN --> [*]
  CANCELLED --> [*]
  EXPIRED --> [*]
```

Example with one seat and three residents. A confirms, B and C wait. When A cancels,
B receives a reservation in that transaction. D arriving now joins behind C. If B times
out, C receives the next offer, even if D refreshes first.

## Delivery and recovery

```mermaid
flowchart LR
 Event[Committed outbox event] --> Claim[Claim 30 second lease]
 Claim --> Local[Local adapter]
 Claim --> SQS[Optional SQS]
 SQS --> Consumer[Validate event ID]
 Consumer --> Insert[Insert inbox if absent]
 Local --> Insert
 Insert --> Ack[Acknowledge after commit]
 SQS -->|Repeated failed receives| DLQ[Dead letter queue]
 Claim -->|Crash or temporary error| Retry[Lease expiry or backoff]
 Retry --> Claim
```

Publisher claims use SKIP LOCKED. Independent event delivery can be reordered.
No database transaction wraps an SQS call. Publishing updates only the current
lease. The worker consumes IDs and inserts from authoritative history. Inbox rows
are ordered by history time. After eight failed attempts an unpublished event needs manual
inspection. Inspect its history and delivery status before deliberately requeuing.
An exhausted publisher is distinct from a consumer DLQ. The database records
intent through outages, but outages longer than an offer can make a notification
arrive too late. Current appointment state always takes precedence.


Clinics, drives and inbox retain JSON arrays. Pass size from 1 to 100 and
return the X-Next-Cursor response header as the next cursor query parameter.
Use the same filters. The final page omits the header. UUIDs break ties on
clinic name, drive start and history timestamp. An absent or inaccessible
cursor row gives an empty page. Reset on a filter change.

V8 distinguishes outbox claims from failed attempts. Operators use
POST /api/v1/ops/outbox/{eventId}/requeue with CSRF after diagnosis. A restricted
database function locks an exhausted unpublished event, records who requested
recovery and enables a new delivery cycle. HTTP 204 indicates eligibility
for retry, 409 indicates no eligible event. Retain old publisher counts during
upgrade. Stop the old publisher before upgrading to avoid mixing semantics.
Booking replay is guaranteed for seven days. The worker prunes only expired
keys using a bounded function. Never blindly retry after that window.
