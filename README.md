# DoseRelay

**What happens when two people try to book the last seat?**

A React and TypeScript portal talks to two Express 5 replicas running on Node.js 24.
PostgreSQL 17 decides who gets a seat. A separate Node worker delivers inbox updates.
A cancellation reserves the seat for the next eligible waiter, with a five-minute
acceptance window. Try the race locally, inspect the SQL and see how notifications recover.

The [local 500-resident experiment](BENCHMARKS.md) produced 100 confirmations,
400 waiting entries and 500 matching inbox deliveries. Booking p95 was
2.10 seconds on Node and 2.07 seconds on Java in individual runs. Both
missed the 500 ms goal. Earlier Java trials include a failed burst.

**Local demo. Terraform validated. No live AWS deployment.**
[Evidence](BENCHMARKS.md) · [System design](ARCHITECTURE.md) · [Deployment limits](DEPLOYMENT.md)

Only synthetic accounts and drives. This is an engineering project with no authority
to schedule real vaccinations. Never enter medical information or real identities.

[![Verify](https://github.com/sarthakp129/DoseRelay/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/sarthakp129/DoseRelay/actions/workflows/verify.yml)
[MIT license](LICENSE)

## See the waitlist recover one seat

Resident 1 books Willow's last seat. Resident 2 joins the waitlist. A cancellation
reserves that seat for Resident 2, who accepts before the timer runs out.

![Recorded browser sequence showing booking, waiting, cancellation, an offer and acceptance](docs/demo/waitlist.gif)

[Drive search](docs/demo/drives.png) · [Timed offer](docs/demo/offer.png)

The sequence uses two synthetic sessions and a disposable local database.
The TypeScript service locks each drive in PostgreSQL, commits the booking with an
audit event and lets a separate worker deliver notifications. Start with
[the transaction walkthrough](LEARNING.md) or run the demo below.
Development used AI assistance. The tests and reproducible experiments are
the evidence for the claims here.

## Local demo on Linux

Use Docker Engine with Compose v2, Node 24, npm 11, OpenSSL and curl.
The demo runs without Java. See [migration and rollback](MIGRATION.md) for
the original Spring reference and the side-by-side tests.
The first run needs access to the image and dependency registries.

From the repository root

```bash
node -v && npm -v
docker info >/dev/null && docker compose version
scripts/setup.sh
(cd frontend && npm ci && npm run check && npm run build)
docker compose --profile app up -d --build --scale api=2 --wait
curl -fsS http://127.0.0.1:3000/api/v1/ops/health/readiness
```

Open http://127.0.0.1:3000 locally. Compose builds the Express image and copies the local frontend build
into Nginx. Rebuild after source changes.
The default Compose profile starts only PostgreSQL on loopback port 5433.

Sign in as **resident1** with the value of DEMO_PASSWORD in your local .env.
Open a private window for **resident2**. Never share the file.

The setup script creates a private ignored .env file. Use DEMO_PASSWORD for residents,
STAFF_PASSWORD for seeded staff, ADMIN_PASSWORD for admin and OPERATOR_PASSWORD for the operator and Prometheus. Keep it local. Existing values are preserved.
The one-shot migrate service applies the versioned SQL, provisions separate API and worker
database logins and seeds an empty accounts table. Use a dedicated PostgreSQL cluster.
The migration container should exit with code 0. Password changes do not
rotate existing accounts, and restarting does not recreate consumed appointments.

| Account | Try this |
|---|---|
| resident1 | Book the one-seat Willow drive |
| resident2 through resident500 | Join the same drive's queue from another browser profile |
| staff1 or staff2 | Create a drive in IST, publish it, manage entries and check in after start |
| admin | Register hospitals, assign staff, manage access and review administrative activity |
| operator | Inspect delivery backlog, recovered seats and health |

Cancel the first booking, refresh the second resident's appointments and accept
or decline the reservation. Check Inbox. Offers default to 300 seconds. Set
OFFER_SECONDS in .env before startup for a shorter demo. Existing deadlines stay fixed.
Staff1 belongs to Willow and staff2 to Lakeview. Drive search matches centre,
district, location, hospital code, state and PIN. A date filter uses India time.

### Run the four-role demo

1. On an older checkout rerun `scripts/setup.sh` to generate the missing admin secret. For existing volumes follow [the upgrade instructions](MIGRATION.md) before restarting. Keep the local .env private.
2. Sign in as **admin** with ADMIN_PASSWORD. Under **Hospitals → Add hospital** enter a fictional centre with a permanent code such as MAPLE-01. Choose **Add staff** on that hospital and create a synthetic login with a new password.
3. Sign out, use the new staff account, create a drive with an open booking window in IST, then publish. The server uses the staff member’s assigned hospital.
4. Sign out, select **Register as a resident**, create a unique demo login and sign in. Open **Hospitals**, search by PIN and choose **View drives**. Book the new drive.
5. Check **Accounts** and **Activity** as admin. Access changes and reassignment end previous sessions. Upcoming published drives block hospital deactivation. An upcoming active appointment blocks resident suspension. Historical records are kept.
6. The **operator** can review operational metrics. Admin and operator have separate permissions.

Use invented aliases and unique demo-only passwords. Registration does not verify identity or implement password recovery. Admins provision staff directly in this local exercise. A public deployment would require a secure invitation and recovery process.

## Verification and monitoring

```bash
(cd frontend && npx playwright install chromium)
(cd server && npm ci --ignore-scripts && npm run build && npm run check)
scripts/node-test.sh
scripts/node-e2e.sh
docker compose --profile app --profile monitor up -d prometheus grafana
docker compose --profile app ps
docker compose --profile app logs --tail 30 worker
```

Use CHROMIUM_PATH to point the E2E script to an existing Chromium executable.
It creates an isolated database on 15433, two API processes on 18090 and 18091,
a worker and Vite on 15173. It removes only its disposable Compose project.
Grafana runs at http://127.0.0.1:3001 with admin and GRAFANA_PASSWORD from .env.
Open **DoseRelay operations**. Prometheus targets are on port 9090.
Allow two scrape intervals for rate charts.

Stop with `docker compose --profile app --profile monitor down`. This keeps the
database. Only use the additional -v option when intentionally deleting local data.

- [Architecture and HTTP interfaces](ARCHITECTURE.md)
- [Beginner walkthrough and interview practice](LEARNING.md)
- [Measured results and reproduction](BENCHMARKS.md)
- [Cloud preparation and teardown](DEPLOYMENT.md)
- [Verified scope, limitations and remaining work](PROGRESS.md)

## Security and upgrades

Setup generates distinct credentials for role groups. Seeded residents share a
demo password and the two seeded staff share another. New accounts have individual hashes. Keep the demo private. BCrypt,
CSRF, PostgreSQL sessions, role and clinic checks, separate database users, CSP and
nosniff are enabled. Helmet enables HSTS in secure-cookie mode. The AWS target uses
native proxy handling behind an ALB-only security group. Never expose it directly.
The form-login limiter allows ten attempts per username and 600 per immediate
network peer in a one-minute window across replicas. Nginx additionally limits
login traffic. The operator scrape also has a separate Basic auth limit.
There is no WAF, automatic rotation or general per-user write quota.

Existing shared-password demo volumes require explicit rotation. Run scripts/setup.sh,
rebuild the images, stop API and worker traffic, then run
`ROTATE_DEMO_CREDENTIALS=true docker compose --profile app run --rm migrate`
only on your dedicated synthetic database. This resets only the seeded demo accounts
using four role-specific values and invalidates all sessions. Restart the stack
without the flag. Database bootstrap uses POSTGRES_PASSWORD. Node processes
receive DB_PASSWORD for their individual role.

## Review the UI

Run `npm run check` from frontend for formatting, ESLint and component tests.
The end-to-end suite checks keyboard-accessible roles, check-in and automatic
axe scans of sign-in, resident discovery and the admin hospital list. Keep ports 15433, 15173, 18090
and 18091 reserved during the entire run, including its database restart.
Staff can search by the short DR- reference. Verify the full UUID before
check-in if there is more than one match.
