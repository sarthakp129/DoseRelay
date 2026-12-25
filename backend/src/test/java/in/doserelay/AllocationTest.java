package in.doserelay;

import static org.assertj.core.api.Assertions.*;

import java.util.*;
import java.util.concurrent.*;
import java.util.function.IntFunction;
import java.util.stream.IntStream;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext
@SpringBootTest(properties = "spring.flyway.enabled=true")
class AllocationTest {
  @Container @ServiceConnection
  static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

  @Autowired Allocation service;
  @Autowired JdbcTemplate db;
  List<Account> people;
  UUID drive;

  @BeforeEach
  void seed() {
    UUID clinic =
        db.queryForObject(
            "INSERT INTO clinics(name,district,location) VALUES ('Demo','D','L') RETURNING id",
            UUID.class);
    drive =
        db.queryForObject(
            """
INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
VALUES (?,1,now()-interval '1 day',now()+interval '1 hour',now()+interval '2 hours',now()) RETURNING id
""",
            UUID.class,
            clinic);
    people =
        db.query(
            """
INSERT INTO accounts(login,password_hash,role)
SELECT gen_random_uuid()::text,'disabled','RESIDENT' FROM generate_series(1,500) RETURNING id
""",
            (r, i) -> new Account(r.getObject(1, UUID.class), "", "RESIDENT", null));
  }

  private <T> List<T> race(int n, IntFunction<T> task) throws Exception {
    var gate = new CyclicBarrier(n);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var jobs =
          IntStream.range(0, n)
              .mapToObj(
                  i ->
                      pool.submit(
                          () -> {
                            gate.await(15, TimeUnit.SECONDS);
                            return task.apply(i);
                          }))
              .toList();
      List<T> results = new ArrayList<>();
      for (var job : jobs) results.add(job.get(30, TimeUnit.SECONDS));
      return results;
    }
  }

  Allocation.Result book(int i) {
    return service.book(people.get(i).id(), drive, UUID.randomUUID());
  }

  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.CsvSource({"100,1", "500,100"})
  void campaign(int n, int seats) throws Exception {
    db.update("UPDATE vaccination_drives SET capacity=? WHERE id=?", seats, drive);
    var results = race(n, this::book);
    assertThat(results).filteredOn(r -> r.state().equals("CONFIRMED")).hasSize(seats);
    assertThat(results).filteredOn(r -> r.state().equals("WAITING")).hasSize(n - seats);
    assertThat(
            db.queryForObject(
                """
                SELECT count(DISTINCT resident_id) FROM appointment_entries
                JOIN appointment_history h ON h.entry_id=appointment_entries.id
                JOIN outbox_events o ON o.id=h.id WHERE drive_id=?
                """,
                Integer.class,
                drive))
        .isEqualTo(n);
  }

  @Test
  void replay() throws Exception {
    UUID key = UUID.randomUUID(), user = people.getFirst().id();
    var replies = race(20, i -> service.book(user, drive, key));
    assertThat(replies).hasSize(20).containsOnly(replies.getFirst());
    assertThatThrownBy(() -> service.book(user, UUID.randomUUID(), key))
        .isInstanceOf(ResponseStatusException.class);
    assertThatThrownBy(() -> book(0))
        .isInstanceOf(org.springframework.dao.DuplicateKeyException.class);
    assertThat(
            db.queryForObject(
                "SELECT count(*) FROM appointment_entries WHERE drive_id=?", Integer.class, drive))
        .isOne();
  }

  @Test
  void duplicateDeliveryAndAbandonedLease() {
    var entry = book(0);
    var worker = new Worker(db, service, "");
    UUID event =
        db.queryForObject(
            "SELECT id FROM appointment_history WHERE entry_id=?", UUID.class, entry.id());
    worker.deliver(event);
    db.update(
        "UPDATE outbox_events SET lease_id=gen_random_uuid(),available_at=now()-interval '1 second'"
            + " WHERE id=?",
        event);
    worker.publish();
    worker.deliver(event);
    assertThat(
            db.queryForObject(
                "SELECT count(*) FROM notification_inbox n JOIN outbox_events o ON n.event_id=o.id"
                    + " WHERE o.id=? AND published_at IS NOT NULL",
                Integer.class,
                event))
        .isOne();
  }

  @Test
  void redistribution() throws Exception {
    var first = book(0);
    var next = book(1);
    var last = book(2);
    assertThatThrownBy(() -> service.change(people.get(2), first.id(), "cancel"))
        .isInstanceOf(ResponseStatusException.class);
    var cancelled =
        race(
            10,
            i -> {
              try {
                service.change(people.getFirst(), first.id(), "cancel");
                return true;
              } catch (ResponseStatusException e) {
                return false;
              }
            });
    assertThat(cancelled).containsOnlyOnce(true);
    assertThat(book(3).state()).isEqualTo("WAITING");
    assertThat(
            db.update(
                "UPDATE appointment_entries SET expires_at=now() WHERE id=? AND state='OFFERED'",
                next.id()))
        .isOne();
    assertThatThrownBy(() -> service.change(people.get(1), next.id(), "accept"))
        .isInstanceOf(ResponseStatusException.class);
    service.sweep(drive);
    assertThat(service.change(people.get(2), last.id(), "accept").state()).isEqualTo("CONFIRMED");
  }

  @Test
  void openingCutoffAndCheckIn() {
    db.update("UPDATE vaccination_drives SET opens_at=now()+interval '1 minute' WHERE id=?", drive);
    assertThatThrownBy(() -> book(0)).isInstanceOf(ResponseStatusException.class);
    db.update("UPDATE vaccination_drives SET opens_at=now()-interval '1 day' WHERE id=?", drive);
    var first = book(0);
    var waiting = book(1);
    UUID clinic =
        db.queryForObject("SELECT clinic_id FROM vaccination_drives WHERE id=?", UUID.class, drive);
    UUID staff =
        db.queryForObject(
            "INSERT INTO accounts(login,password_hash,role,clinic_id) VALUES"
                + " (gen_random_uuid()::text,'disabled','STAFF',?) RETURNING id",
            UUID.class,
            clinic);
    var user = new Account(staff, "", "STAFF", clinic);
    assertThatThrownBy(() -> service.change(user, first.id(), "check-in"))
        .isInstanceOf(ResponseStatusException.class);
    db.update("UPDATE vaccination_drives SET cutoff_at=now(),starts_at=now() WHERE id=?", drive);
    assertThatThrownBy(() -> book(2)).isInstanceOf(ResponseStatusException.class);
    assertThat(service.change(user, first.id(), "check-in").state()).isEqualTo("CHECKED_IN");
    assertThat(
            db.queryForObject(
                "SELECT state FROM appointment_entries WHERE id=?", String.class, waiting.id()))
        .isEqualTo("EXPIRED");
    assertThatThrownBy(() -> service.change(user, first.id(), "check-in"))
        .isInstanceOf(ResponseStatusException.class);
  }

  @Test
  void declineAndRaceExpiry() throws Exception {
    var first = book(0);
    var next = book(1);
    var last = book(2);
    service.change(people.get(0), first.id(), "cancel");
    service.change(people.get(1), next.id(), "decline");
    UUID fourth = book(3).id();
    assertThat(
            db.update(
                "UPDATE appointment_entries SET expires_at=clock_timestamp()+interval '10"
                    + " milliseconds' WHERE id=? AND state='OFFERED'",
                last.id()))
        .isOne();
    var winners =
        race(
            12,
            i -> {
              if (i % 2 == 0) {
                service.sweep(drive);
                return false;
              }
              try {
                service.change(people.get(2), last.id(), "accept");
                return true;
              } catch (ResponseStatusException ex) {
                return false;
              }
            });
    Thread.sleep(15);
    service.sweep(drive);
    long won = winners.stream().filter(Boolean::booleanValue).count();
    assertThat(won).isLessThanOrEqualTo(1);
    assertThat(
            db.queryForObject(
                "SELECT state FROM appointment_entries WHERE id=?", String.class, last.id()))
        .isEqualTo(won == 1 ? "CONFIRMED" : "EXPIRED");
    assertThat(
            db.queryForObject(
                "SELECT state FROM appointment_entries WHERE id=?", String.class, fourth))
        .isEqualTo(won == 1 ? "WAITING" : "OFFERED");
    assertThat(
            db.queryForObject(
                "SELECT count(*) FROM appointment_history WHERE entry_id=? AND"
                    + " from_state='OFFERED'",
                Integer.class,
                last.id()))
        .isOne();
  }

  @Test
  void staffPagesUseGlobalRanksAndTotals(@Autowired Directory directory) {
    var clinic =
        db.queryForObject("SELECT clinic_id FROM vaccination_drives WHERE id=?", UUID.class, drive);
    var staff = new Account(UUID.randomUUID(), "", "STAFF", clinic);
    book(0);
    db.update(
        """
WITH users AS (INSERT INTO accounts(login,password_hash,role)
SELECT gen_random_uuid()::text,'disabled','RESIDENT' FROM generate_series(1,20000) RETURNING id)
INSERT INTO appointment_entries(drive_id,resident_id,state) SELECT ?,id,'WAITING' FROM users
""",
        drive);
    var first = directory.summary(staff, drive, Long.MAX_VALUE, 100, "");
    assertThat(first.total()).isEqualTo(20001);
    assertThat(first.counts()).containsEntry("WAITING", 20000L).containsEntry("CONFIRMED", 1L);
    assertThat(first.items()).hasSize(100);
    assertThat(first.items().getFirst()).containsEntry("position", 20000L);
    var second = directory.summary(staff, drive, Long.parseLong(first.nextCursor()), 100, "");
    assertThat(second.items()).hasSize(100).doesNotContainAnyElementsOf(first.items());
    var row = second.items().getFirst();
    assertThat(row).containsEntry("position", 19900L);
    var filtered =
        directory.summary(
            staff, drive, Long.MAX_VALUE, 100, row.get("id").toString().toUpperCase());
    assertThat(filtered.items()).containsExactly(row);
    assertThat(filtered.counts()).isEqualTo(first.counts());
    assertThat(filtered.nextCursor()).isNull();
    var other = new Account(staff.id(), "", "STAFF", UUID.randomUUID());
    assertThatThrownBy(() -> directory.summary(other, drive, Long.MAX_VALUE, 100, ""))
        .isInstanceOf(ResponseStatusException.class);
  }

  @Test
  void databaseRejectsBypassedCapacity() throws Exception {
    var outcomes =
        race(
            2,
            i -> {
              try {
                db.update(
                    "INSERT INTO appointment_entries(drive_id,resident_id,state) VALUES"
                        + " (?,?,'CONFIRMED')",
                    drive,
                    people.get(i).id());
                return true;
              } catch (org.springframework.dao.DataIntegrityViolationException ex) {
                assertThat(ex.getMostSpecificCause().getMessage())
                    .contains("Drive capacity exceeded");
                return false;
              }
            });
    assertThat(outcomes).containsExactlyInAnyOrder(true, false);
    assertThat(
            db.queryForObject(
                "SELECT count(*) FROM appointment_entries WHERE drive_id=?", Integer.class, drive))
        .isOne();
    assertThatThrownBy(
            () ->
                db.update(
                    "INSERT INTO appointment_entries(drive_id,resident_id,state,expires_at) VALUES"
                        + " (?,?,'OFFERED',now()+interval '1 second')",
                    drive,
                    people.get(2).id()))
        .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
  }

  @Test
  void keysetsHandleTiesAndStopAtTheEnd(@Autowired Directory directory) {
    var person = people.getFirst();
    var clinic =
        db.queryForObject("SELECT clinic_id FROM vaccination_drives WHERE id=?", UUID.class, drive);
    db.update(
        "INSERT INTO clinics(name,district,location) SELECT 'Paging','district','town' FROM"
            + " generate_series(1,150)");
    db.update(
        """
INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
SELECT ?,1,now(),now()+interval '1 hour',now()+interval '2 hours',now() FROM generate_series(1,150)
""",
        clinic);
    db.update(
        """
INSERT INTO appointment_entries(drive_id,resident_id,state) SELECT ?,?,'CANCELLED' FROM generate_series(1,150)
""",
        drive,
        person.id());
    db.update(
        """
INSERT INTO notification_inbox(event_id,resident_id,delivered_at) SELECT h.id,e.resident_id,now()
FROM appointment_history h JOIN appointment_entries e ON e.id=h.entry_id WHERE e.drive_id=?
""",
        drive);
    java.util.List<java.util.function.Function<UUID, List<Map<String, Object>>>> sources =
        List.of(
            c -> directory.clinics("Paging", c, 100),
            c -> directory.drives(person, "Demo", null, c, 100),
            c -> directory.inbox(person, c, 100));
    for (var source : sources) {
      var first = source.apply(null);
      assertThat(first).hasSize(101);
      var second = source.apply((UUID) first.get(99).get("id"));
      assertThat(second).isNotEmpty().hasSizeLessThanOrEqualTo(100);
      assertThat(second.getFirst()).isEqualTo(first.getLast());
      assertThat(second).doesNotContainAnyElementsOf(first.subList(0, 100));
    }
  }

  @Test
  void workerOnlyPurgesExpiredKeys() {
    book(0);
    book(1);
    db.update(
        "UPDATE idempotency_requests SET created_at=now()-interval '8 days' WHERE resident_id=?",
        people.getFirst().id());
    new Worker(db, service, "").pruneKeys();
    assertThat(
            db.queryForList(
                "SELECT resident_id FROM idempotency_requests WHERE drive_id=?", UUID.class, drive))
        .containsExactly(people.get(1).id());
    assertThat(
            db.queryForObject(
                "SELECT count(*) FROM appointment_entries WHERE drive_id=?", Integer.class, drive))
        .isEqualTo(2);
  }
}
