package in.doserelay;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.UUID;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import software.amazon.awssdk.services.sqs.*;
import software.amazon.awssdk.services.sqs.model.*;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext
@SpringBootTest(properties = "spring.flyway.enabled=true")
class DeliveryTest {
  @Container @ServiceConnection
  static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

  @Test
  void failedSendRemainsRetryableAndOnlyPersistedInboxRowsAreAcknowledged(
      @Autowired JdbcTemplate db,
      @Autowired Allocation allocation,
      @Autowired Directory directory) {
    UUID entry =
        db.queryForObject(
            """
WITH clinic AS (
  INSERT INTO clinics(name,district,location) VALUES ('Queue demo','District','Town') RETURNING id
), drive AS (
  INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
  SELECT id,1,now()-interval '1 hour',now()+interval '1 hour',now()+interval '2 hours',now() FROM clinic RETURNING id
), resident AS (
  INSERT INTO accounts(login,password_hash,role) VALUES ('demo-queue','disabled','RESIDENT') RETURNING id
)
INSERT INTO appointment_entries(drive_id,resident_id,state)
SELECT drive.id,resident.id,'CONFIRMED' FROM drive,resident RETURNING id
""",
            UUID.class);
    UUID event =
        db.queryForObject("SELECT id FROM appointment_history WHERE entry_id=?", UUID.class, entry);
    var sqs = mock(SqsClient.class);
    var builder = mock(SqsClientBuilder.class, RETURNS_SELF);
    when(builder.build()).thenReturn(sqs);
    try (var factory = mockStatic(SqsClient.class)) {
      factory.when(SqsClient::builder).thenReturn(builder);
      try (var worker = new Worker(db, allocation, "https://queue.invalid/demo")) {
        var failures = new java.util.concurrent.atomic.AtomicInteger(8);
        when(sqs.sendMessage(
                org.mockito.ArgumentMatchers.<Consumer<SendMessageRequest.Builder>>any()))
            .thenAnswer(
                call -> {
                  if (failures.getAndDecrement() > 0) throw new IllegalStateException("offline");
                  return SendMessageResponse.builder().build();
                });
        worker.publish();
        assertThat(
                db.queryForObject(
                    """
SELECT published_at IS NULL AND attempts=1 AND lease_id IS NULL AND available_at>now()
FROM outbox_events WHERE id=?
""",
                    Boolean.class,
                    event))
            .isTrue();
        for (int i = 1; i < 8; i++) {
          db.update("UPDATE outbox_events SET available_at=now() WHERE id=?", event);
          worker.publish();
        }
        assertThat(
                db.queryForObject(
                    "SELECT attempts FROM outbox_events WHERE id=?", Integer.class, event))
            .isEqualTo(8);
        var actor =
            db.queryForObject(
                "INSERT INTO accounts(login,password_hash,role) VALUES"
                    + " ('recovery','disabled','OPERATOR') RETURNING id",
                UUID.class);
        var operator = new Account(actor, "recovery", "OPERATOR", null);
        directory.requeue(operator, event);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> directory.requeue(operator, event))
            .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThat(
                db.queryForObject(
                    "SELECT count(*) FROM outbox_requeues WHERE event_id=?", Integer.class, event))
            .isOne();
        worker.publish();
        assertThat(
                db.queryForObject(
                    "SELECT published_at IS NOT NULL FROM outbox_events WHERE id=?",
                    Boolean.class,
                    event))
            .isTrue();

        var valid = Message.builder().body(event.toString()).receiptHandle("valid").build();
        var unknown =
            Message.builder().body(UUID.randomUUID().toString()).receiptHandle("unknown").build();
        when(sqs.receiveMessage(
                org.mockito.ArgumentMatchers.<Consumer<ReceiveMessageRequest.Builder>>any()))
            .thenReturn(ReceiveMessageResponse.builder().messages(valid, unknown, valid).build());
        when(sqs.deleteMessage(
                org.mockito.ArgumentMatchers.<Consumer<DeleteMessageRequest.Builder>>any()))
            .thenAnswer(
                call -> {
                  var request = DeleteMessageRequest.builder();
                  call.<Consumer<DeleteMessageRequest.Builder>>getArgument(0).accept(request);
                  assertThat(request.build().receiptHandle()).isEqualTo("valid");
                  assertThat(
                          db.queryForObject(
                              "SELECT count(*) FROM notification_inbox WHERE event_id=?",
                              Integer.class,
                              event))
                      .isOne();
                  return DeleteMessageResponse.builder().build();
                });
        worker.consume();
        verify(sqs, times(2))
            .deleteMessage(
                org.mockito.ArgumentMatchers.<Consumer<DeleteMessageRequest.Builder>>any());
      }
    }
  }
}
