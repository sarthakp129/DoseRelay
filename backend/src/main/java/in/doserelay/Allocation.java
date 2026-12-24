package in.doserelay;

import static org.springframework.http.HttpStatus.*;

import java.util.*;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class Allocation {
  record Result(UUID id, String state) {}

  private final JdbcTemplate db;
  private final int seconds;
  private final Semaphore writers;
  private final org.springframework.transaction.support.TransactionTemplate transactions;

  Allocation(
      JdbcTemplate db,
      org.springframework.transaction.support.TransactionTemplate transactions,
      @Value("${spring.datasource.hikari.maximum-pool-size:5}") int poolSize,
      @Value("${offer.seconds:300}") int seconds) {
    this.db = db;
    // Throttle local admission only. PostgreSQL still owns all seat and queue decisions.
    // Leave room for session reads, authentication and other requests during a burst.
    this.writers = new Semaphore(Math.max(1, poolSize - 2), true);
    this.transactions = transactions;
    if (seconds < 1) throw new IllegalArgumentException("Offer duration must be positive");
    this.seconds = seconds;
  }

  // Always acquire the parent lock before examining seats. Subsequent statements
  // under READ COMMITTED can see the transaction that released the lock.
  private int lock(UUID drive) {
    db.execute("SET LOCAL lock_timeout = '3s'");
    return db
        .query("SELECT * FROM lock_published_drive(?)", (rs, i) -> rs.getInt(1), drive)
        .stream()
        .findFirst()
        .orElseThrow(() -> new ResponseStatusException(NOT_FOUND));
  }

  private void actor(UUID id) {
    db.queryForObject(
        "SELECT set_config('app.actor',?,true)", String.class, id == null ? "" : id.toString());
  }

  private int free(UUID drive, int capacity) {
    return capacity
        - db.queryForObject(
            """
            SELECT count(*) FROM appointment_entries
            WHERE drive_id=? AND state IN ('CONFIRMED','OFFERED','CHECKED_IN')
            """,
            Integer.class,
            drive);
  }

  private int reconcile(UUID drive, int capacity) {
    db.update(
        """
        UPDATE appointment_entries e SET state='EXPIRED', expires_at=NULL
        FROM vaccination_drives d WHERE e.drive_id=d.id AND d.id=?
        AND e.state IN ('WAITING','OFFERED')
        AND (e.expires_at<=clock_timestamp() OR d.cutoff_at<=clock_timestamp())
        """,
        drive);
    int available = free(drive, capacity);
    if (available <= 0) return 0;
    int promoted =
        db.update(
            """
            UPDATE appointment_entries SET state='OFFERED',
              expires_at=least(d.cutoff_at,clock_timestamp()+? * interval '1 second')
            FROM vaccination_drives d WHERE d.id=? AND clock_timestamp()<d.cutoff_at
            AND appointment_entries.id IN (
                SELECT id FROM appointment_entries WHERE drive_id=? AND state='WAITING'
                ORDER BY queue_no LIMIT ?)
            """,
            seconds,
            drive,
            drive,
            available);
    return available - promoted;
  }

  @Transactional
  public void sweep(UUID drive) {
    reconcile(drive, lock(drive));
  }

  // Only retry known transient failures. Sleep after transaction cleanup and reuse the key.
  public Result book(UUID resident, UUID drive, UUID key) {
    for (int attempt = 1; ; attempt++) {
      try {
        return admittedBooking(resident, drive, key);
      } catch (org.springframework.transaction.CannotCreateTransactionException
          | org.springframework.dao.TransientDataAccessException ex) {
        if (attempt >= 3) throw ex;
        try {
          Thread.sleep(
              java.util.concurrent.ThreadLocalRandom.current().nextLong(40, 100L << attempt));
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          throw ex;
        }
      }
    }
  }

  private Result admittedBooking(UUID resident, UUID drive, UUID key) {
    try {
      if (!writers.tryAcquire(6, TimeUnit.SECONDS)) {
        throw new ResponseStatusException(SERVICE_UNAVAILABLE);
      }
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      throw new ResponseStatusException(SERVICE_UNAVAILABLE);
    }

    try {
      return transactions.execute(status -> allocate(resident, drive, key));
    } finally {
      writers.release();
    }
  }

  private Result allocate(UUID resident, UUID drive, UUID key) {
    db.execute("SET LOCAL lock_timeout = '3s'");
    if (db.update(
            """
            INSERT INTO idempotency_requests(resident_id,request_key,drive_id)
            VALUES (?,?,?) ON CONFLICT DO NOTHING
            """,
            resident,
            key,
            drive)
        == 0) {
      return db.queryForObject(
          "SELECT * FROM idempotency_requests WHERE resident_id=? AND request_key=?",
          (r, i) -> {
            if (!drive.equals(r.getObject("drive_id"))) throw new ResponseStatusException(CONFLICT);
            return new Result(r.getObject("entry_id", UUID.class), r.getString("outcome"));
          },
          resident,
          key);
    }
    int capacity = lock(drive);
    int remaining = reconcile(drive, capacity);
    actor(resident);
    String state = remaining > 0 ? "CONFIRMED" : "WAITING";
    UUID entry =
        db
            .query(
                """
                INSERT INTO appointment_entries(resident_id,drive_id,state)
                SELECT ?,id,? FROM vaccination_drives WHERE id=? AND opens_at<=clock_timestamp()
                  AND cutoff_at>clock_timestamp() RETURNING id
                """,
                (r, i) -> r.getObject(1, UUID.class),
                resident,
                state,
                drive)
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(UNPROCESSABLE_ENTITY));
    db.update(
        "UPDATE idempotency_requests SET entry_id=?,outcome=? WHERE resident_id=? AND"
            + " request_key=?",
        entry,
        state,
        resident,
        key);
    return new Result(entry, state);
  }

  @Transactional
  public Result change(Account account, UUID entry, String action) {
    boolean staff = action.equals("check-in");
    UUID drive =
        db
            .query(
                """
                SELECT d.id FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id
                WHERE e.id=? AND ((? AND d.clinic_id=?) OR (NOT ? AND e.resident_id=?))
                """,
                (r, i) -> r.getObject(1, UUID.class),
                entry,
                staff,
                account.clinic(),
                staff,
                account.id())
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(NOT_FOUND));
    int capacity = lock(drive);
    reconcile(drive, capacity);
    actor(account.id());
    String state =
        switch (action) {
          case "accept" -> "CONFIRMED";
          case "decline", "cancel" -> "CANCELLED";
          case "check-in" -> "CHECKED_IN";
          default -> throw new ResponseStatusException(BAD_REQUEST);
        };
    int count =
        db.update(
            """
UPDATE appointment_entries e SET state=?, expires_at=NULL FROM vaccination_drives d
WHERE e.id=? AND e.drive_id=d.id AND CASE ?
  WHEN 'check-in' THEN e.state='CONFIRMED' AND clock_timestamp()>=d.starts_at
  WHEN 'cancel' THEN e.state IN ('CONFIRMED','OFFERED','WAITING') AND clock_timestamp()<d.starts_at
        AND (e.expires_at IS NULL OR e.expires_at>clock_timestamp())
  ELSE e.state='OFFERED' AND e.expires_at>clock_timestamp() END
""",
            state,
            entry,
            action);
    if (count != 1) throw new ResponseStatusException(CONFLICT);
    if (state.equals("CANCELLED")) {
      actor(null);
      reconcile(drive, capacity);
    }
    return new Result(entry, state);
  }
}
