# Interview practice

**Why PostgreSQL with Express?** The workload has related accounts, clinics,
drives and reservations. Transactions and deferred constraints protect changes
across rows. Prisma handles account reads. Explicit SQL shows the lock order.

**Can one Node process race itself?** Yes. While an async function waits for
a database result another request can run. A local variable also cannot
coordinate the second replica. The database serializes changes for one drive.

**Why two pools?** A request waiting for a hot row still owns a connection.
Separate booking and general pools limit interference. The cost is more
connections per replica. They cannot remove the one-drive bottleneck.

**Would you add Redis?** Only after measuring a read bottleneck. A cached
seat count can be stale. The write must still recheck occupancy in PostgreSQL.

**Where can a notification be duplicated?** After a successful send and
before marking the outbox event published. The lease expires, a worker
retries and the unique inbox event ID prevents a second visible row.

**What did the benchmarks prove?** Explain both the SQL integrity checks
and the HTTP failures. A drive with exactly 100 confirmations can still have
users whose requests failed. Compare like-for-like trials in BENCHMARKS.md.

**What ran on AWS?** No deployment. Explain the optional design, cost gate
and teardown from DEPLOYMENT.md, then demonstrate local replica recovery.
