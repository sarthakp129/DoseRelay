# Who gets the last seat?

In server/src/allocation.ts, follow book → allocate → reconcile. Keep the
same pg client until COMMIT. Sending BEGIN to a pool and then making a query
through another pooled connection loses the transaction boundary.

1. Claim the resident and request key first. A concurrent insert waits for
   the original transaction. Replay returns the original outcome. Read
   /me/entries for current state. Reuse with a different drive gives 409.
2. Lock the drive through lock_published_drive. READ COMMITTED gives the
   next statement a fresh view of changes made by the previous lock holder.
3. Expire overdue reservations using database time. Count confirmations,
   offers and check-ins. Offer free seats to the lowest waiting queue numbers
   before admitting a new resident. Queue order is database admission order.
4. Commit the entry, audit transition, outbox row and replay result together.
   A duplicate active row fails the partial unique index. An over-capacity
   direct insert hits the deferred trigger. Both roll back the whole change.

A cancellation calls reconciliation again before commit so another writer
cannot take the released seat first. An expired accept fails even with the
worker stopped. Its transaction rolls back, so expiry cleanup may still be
needed by the next writer or worker.

The API retries deadlock, serialization and lock-timeout failures up to three
attempts with jitter. An uncertain network outcome is different. Retry the
same key within the seven-day replay window. Never blindly retry a new key.
No external queue call runs inside a booking transaction.

## Practice

Run scripts/node-test.sh. Find the tests for 20 simultaneous retries and a
direct write past capacity. Then follow the SQL in server/src/sql.ts and
V3, V4, V7 and V8 under backend/src/main/resources/db/migration.
