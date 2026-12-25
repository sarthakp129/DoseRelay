package in.doserelay;

import java.time.Duration;
import java.util.*;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.*;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.sqs.SqsClient;

@Component
@Profile("worker")
class Worker implements AutoCloseable {
  private static final Logger log = LoggerFactory.getLogger(Worker.class);
  private final JdbcTemplate db;
  private final Allocation allocation;
  private final String queue;
  private final SqsClient sqs;

  @Value("${sweep.heartbeat.log:false}")
  private boolean heartbeatLog;

  private Long lastMarker;

  Worker(JdbcTemplate db, Allocation allocation, @Value("${queue.url:}") String queue) {
    this.db = db;
    this.allocation = allocation;
    this.queue = queue;
    sqs =
        queue.isBlank()
            ? null
            : SqsClient.builder()
                .overrideConfiguration(c -> c.apiCallTimeout(Duration.ofSeconds(8)))
                .build();
  }

  @Scheduled(fixedDelay = 60000)
  void pruneKeys() {
    db.queryForObject("SELECT prune_request_keys()", Integer.class);
  }

  @Scheduled(fixedDelay = 1000)
  void expire() {
    var drives =
        db.queryForList(
            """
SELECT drive_id FROM appointment_entries WHERE state='OFFERED' AND expires_at<=now()
UNION
SELECT d.id FROM vaccination_drives d WHERE d.cutoff_at<=now()
  AND EXISTS (SELECT FROM appointment_entries e WHERE e.drive_id=d.id AND e.state='WAITING')
ORDER BY 1 LIMIT 100
""",
            UUID.class);
    boolean healthy = true;
    for (var drive : drives) {
      try {
        allocation.sweep(drive);
      } catch (RuntimeException ex) {
        healthy = false;
        log.warn("Sweep failed on {}", drive, ex);
      }
    }
    if (healthy) {
      int changed =
          db.update(
              """
UPDATE worker_heartbeat SET last_seen=clock_timestamp()
WHERE last_seen IS NULL OR last_seen < clock_timestamp() - interval '10 seconds'
""");
      if (heartbeatLog && changed == 1) {
        long now = System.nanoTime();
        if (lastMarker == null || now - lastMarker >= Duration.ofSeconds(30).toNanos()) {
          log.info("DoseRelay sweep healthy");
          lastMarker = now;
        }
      }
    }
  }

  // One atomic claim per network call. A stopped process leaves a renewable lease.
  @Scheduled(fixedDelay = 500)
  void publish() {
    for (int i = 0; i < 50; i++) {
      UUID lease = UUID.randomUUID();
      var rows =
          db.queryForList(
              """
UPDATE outbox_events SET lease_id=?, available_at=now()+interval '30 seconds',claims=claims+1
WHERE id=(SELECT id FROM outbox_events WHERE published_at IS NULL AND attempts<8
  AND available_at<=now() ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id
""",
              UUID.class,
              lease);
      if (rows.isEmpty()) return;
      UUID event = rows.getFirst();
      try {
        if (sqs == null) deliver(event);
        else sqs.sendMessage(b -> b.queueUrl(queue).messageBody(event.toString()));
        db.update(
            "UPDATE outbox_events SET published_at=now(),lease_id=NULL WHERE id=? AND lease_id=?",
            event,
            lease);
      } catch (RuntimeException ex) {
        log.warn("Delivery retry scheduled for {} ({})", event, ex.getClass().getSimpleName());
        db.update(
            """
            UPDATE outbox_events SET lease_id=NULL, attempts=attempts+1,
            available_at=now()+(power(2,attempts+1)+random())*interval '1 second'
            WHERE id=? AND lease_id=?
            """,
            event,
            lease);
        return;
      }
    }
  }

  void deliver(UUID event) {
    int inserted =
        db.update(
            """
            INSERT INTO notification_inbox(event_id,resident_id)
            SELECT o.id,e.resident_id FROM outbox_events o JOIN appointment_history h ON h.id=o.id
            JOIN appointment_entries e ON e.id=h.entry_id WHERE o.id=? ON CONFLICT DO NOTHING
            """,
            event);
    if (inserted == 0
        && !db.queryForObject(
            "SELECT EXISTS(SELECT FROM notification_inbox WHERE event_id=?)", Boolean.class, event))
      throw new IllegalArgumentException("Unknown event");
  }

  @Scheduled(fixedDelay = 1000)
  void consume() {
    if (sqs == null) return;
    var batch =
        sqs.receiveMessage(b -> b.queueUrl(queue).waitTimeSeconds(2).maxNumberOfMessages(10));
    for (var message : batch.messages()) {
      try {
        deliver(UUID.fromString(message.body()));
        sqs.deleteMessage(b -> b.queueUrl(queue).receiptHandle(message.receiptHandle()));
      } catch (RuntimeException ex) {
        log.warn(
            "Unacknowledged message {} ({})", message.messageId(), ex.getClass().getSimpleName());
      }
    }
  }

  public void close() {
    if (sqs != null) sqs.close();
  }
}
