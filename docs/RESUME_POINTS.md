# Evidence-backed project bullets

- Migrated a vaccination booking demo from Spring Boot to Express and strict
  TypeScript while preserving PostgreSQL row locks, FIFO offers and an
  idempotent transactional outbox.
- Tested two API replicas against the same 11 browser journeys as the Java
  reference, including session sharing, mobile booking and database recovery.
- Verified 100 simultaneous requests for one seat using local k6, with one
  confirmation, 99 waiting entries and 100 matching inbox deliveries.

Use the measured latency alongside the test setup in BENCHMARKS.md.
Do not present this synthetic demo as a deployed healthcare service.
