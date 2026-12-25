package in.doserelay;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.*;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
@Profile("!worker & !migrate")
class Telemetry {
  private final Directory directory;
  private final JdbcTemplate db;
  private final AtomicReference<Map<String, Object>> values = new AtomicReference<>(Map.of());

  Telemetry(Directory directory, JdbcTemplate db, MeterRegistry registry) {
    this.directory = directory;
    this.db = db;
    for (String name :
        List.of(
            "pending",
            "oldest_seconds",
            "failed",
            "offered",
            "waiting",
            "recovered",
            "confirmed",
            "expired",
            "worker_age_seconds",
            "lock_waiters")) {
      Gauge.builder(
              "doserelay." + name,
              values,
              v -> ((Number) v.get().getOrDefault(name, Double.NaN)).doubleValue())
          .register(registry);
    }
  }

  @Scheduled(fixedDelay = 15000, initialDelay = 5000)
  void sample() {
    try {
      var data = directory.metrics();
      data.putAll(
          db.queryForMap(
              """
SELECT count(*) FILTER(WHERE state='CONFIRMED') confirmed,
  count(*) FILTER(WHERE state='EXPIRED') expired,
  (SELECT case when last_seen is null then -1
    else greatest(0,extract(epoch FROM clock_timestamp()-last_seen)) end
    FROM worker_heartbeat) worker_age_seconds,
  (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock') lock_waiters
FROM appointment_entries
"""));
      values.set(data);
    } catch (RuntimeException error) {
      values.set(Map.of());
      throw error;
    }
  }
}
