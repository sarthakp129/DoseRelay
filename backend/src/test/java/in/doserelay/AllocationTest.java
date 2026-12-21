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
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext
@SpringBootTest(properties="spring.flyway.enabled=true")
class AllocationTest {
  @Container @ServiceConnection
  static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:17-alpine");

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
}
