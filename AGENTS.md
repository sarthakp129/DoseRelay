# Working on DoseRelay

Start with this file, README.md, PROGRESS.md, ARCHITECTURE.md and relevant code.
Verify inherited claims. Use the existing checkout. Work autonomously across small
tested milestones and preserve unrelated edits. Explain decisions briefly in chat.
Keep the beginner walkthrough and interview questions in LEARNING.md, evidence
in BENCHMARKS.md, infrastructure and cost gates in DEPLOYMENT.md. Update PROGRESS
with verified state, failures, blockers and an exact next action before stopping.

- Java 21 Spring Boot modular monolith. Keep API and worker independently runnable.
  Use typed HTTP inputs, transactional services, parameterized JDBC and new Flyway
  migrations. Never edit applied migrations. React with strict TypeScript and Tailwind.
- PostgreSQL owns allocation. Lock the drive first for capacity changes after any
  booking key claim. Enforce admission FIFO, DB deadlines, one active entry and
  original-response replay. Audit and outbox belong to the commit. No queue calls
  while holding database locks. Bound retries and make consumers idempotent.
- Only synthetic data. Keep credentials, logs containing secrets, state and patient
  details out of Git and chat. Enforce roles, ownership, CSRF and least privilege.
  No destructive actions, remote push, external publishing, purchases, cloud
  provisioning or terraform apply without explicit permission.
- Run backend ./mvnw clean verify with Docker. In frontend run npm ci, npm run check
  and npm run build. Then scripts/e2e.sh from the root. Test races, rollback and
  authorization changes with isolated databases. Never weaken assertions. Use only
  disposable local targets for k6 and failure experiments. Never claim skipped or
  hosted checks passed. Capture command, revision, setup, latency and integrity.
- Keep development affordable and reproducible. Avoid speculative infrastructure,
  Redis and additional platforms until measurements or a concrete use justify them.
