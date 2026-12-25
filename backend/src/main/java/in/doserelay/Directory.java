package in.doserelay;

import static org.springframework.http.HttpStatus.*;

import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.web.server.ResponseStatusException;

@Repository
class Directory {
  private final JdbcTemplate db;

  Directory(JdbcTemplate db) {
    this.db = db;
  }

  List<Map<String, Object>> clinics(String q, UUID cursor, int size) {
    return db.queryForList(
        """
        SELECT id,name,district,location FROM clinics
        WHERE concat_ws(' ',name,district,location) ILIKE '%'||?||'%'
        AND (?::uuid IS NULL OR (name,id)>(SELECT name,id FROM clinics WHERE id=?))
        ORDER BY name,id LIMIT ?
        """,
        q, cursor, cursor, size + 1);
  }

  List<Map<String, Object>> drives(Account user, String q, LocalDate day, UUID cursor, int size) {
    return db.queryForList(
        """
SELECT d.*, c.name,c.location,c.district, d.capacity-count(e.id) remaining,
d.published_at IS NOT NULL AND clock_timestamp()>=opens_at AND clock_timestamp()<cutoff_at AS open
FROM vaccination_drives d JOIN clinics c ON c.id=d.clinic_id
LEFT JOIN appointment_entries e ON e.drive_id=d.id AND e.state IN ('CHECKED_IN','OFFERED','CONFIRMED')
WHERE ((?='STAFF' AND d.clinic_id=?) OR (?='RESIDENT' AND d.published_at IS NOT NULL AND starts_at>now()))
AND concat_ws(' ',name,district,location) ILIKE '%'||?||'%'
AND (?::date IS NULL OR (starts_at AT TIME ZONE 'Asia/Kolkata')::date=?)
AND (?::uuid IS NULL OR (d.starts_at,d.id)<(SELECT starts_at,id FROM vaccination_drives
 WHERE id=? AND ((?='STAFF' AND clinic_id=?) OR (?='RESIDENT' AND published_at IS NOT NULL AND starts_at>now()))))
GROUP BY d.id,c.id ORDER BY d.starts_at DESC,d.id DESC LIMIT ?
""",
        user.role(),
        user.clinic(),
        user.role(),
        q,
        day,
        day,
        cursor,
        cursor,
        user.role(),
        user.clinic(),
        user.role(),
        size + 1);
  }

  UUID create(Account user, Api.Draft draft) {
    if (!draft.opens().isBefore(draft.cutoff()) || draft.cutoff().isAfter(draft.start()))
      throw new ResponseStatusException(UNPROCESSABLE_ENTITY);
    return db.queryForObject(
        """
        INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at)
        VALUES (?,?,?,?,?) RETURNING id
        """,
        UUID.class,
        user.clinic(),
        draft.capacity(),
        draft.opens(),
        draft.cutoff(),
        draft.start());
  }

  void publish(Account user, UUID drive) {
    if (db.update(
            """
            UPDATE vaccination_drives SET published_at=clock_timestamp()
            WHERE id=? AND clinic_id=? AND published_at IS NULL AND cutoff_at>clock_timestamp()
            """,
            drive,
            user.clinic())
        != 1) throw new ResponseStatusException(CONFLICT);
  }

  record Summary(
      List<Map<String, Object>> items, long total, Map<String, Long> counts, String nextCursor) {}

  // Rank the full queue before applying search or cursor filters.
  private static final String STAFF_PAGE =
      """
WITH ranked AS (
  SELECT e.id,e.drive_id,e.state,e.created_at,e.expires_at,c.name,d.starts_at,e.queue_no,
    CASE WHEN state='WAITING' THEN row_number() OVER (PARTITION BY state ORDER BY queue_no) END AS position
  FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id
  JOIN clinics c ON c.id=d.clinic_id WHERE d.clinic_id=? AND d.id=?
)
SELECT * FROM ranked WHERE queue_no<? AND id::text LIKE ?
ORDER BY queue_no DESC
LIMIT ?
""";

  @org.springframework.transaction.annotation.Transactional(
      readOnly = true,
      isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
  public Summary summary(Account user, UUID drive, long cursor, int size, String ref) {
    if (!db.queryForObject(
        "SELECT EXISTS(SELECT FROM vaccination_drives WHERE id=? AND clinic_id=?)",
        Boolean.class,
        drive,
        user.clinic())) throw new ResponseStatusException(NOT_FOUND);
    Map<String, Long> counts = new LinkedHashMap<>();
    for (String state :
        List.of("WAITING", "CONFIRMED", "OFFERED", "CHECKED_IN", "CANCELLED", "EXPIRED"))
      counts.put(state, 0L);
    db.query(
        "SELECT state,count(*) FROM appointment_entries WHERE drive_id=? GROUP BY state",
        rs -> {
          counts.put(rs.getString(1), rs.getLong(2));
        },
        drive);
    var rows =
        db.queryForList(
            STAFF_PAGE,
            user.clinic(),
            drive,
            cursor,
            "%" + ref.toLowerCase(Locale.ROOT) + "%",
            size + 1);
    String next = null;
    if (rows.size() > size) {
      rows.removeLast();
      next = rows.getLast().get("queue_no").toString();
    }
    rows.forEach(row -> row.remove("queue_no"));
    return new Summary(
        rows, counts.values().stream().mapToLong(Long::longValue).sum(), counts, next);
  }

  List<Map<String, Object>> entries(Account user) {
    return db.queryForList(
        """
SELECT e.id,e.drive_id,e.state,e.created_at,e.expires_at,c.name,d.starts_at,
CASE WHEN state='WAITING' THEN (SELECT count(*) FROM appointment_entries w
  WHERE w.drive_id=e.drive_id AND w.state='WAITING' AND w.queue_no<=e.queue_no) END AS position
FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id JOIN clinics c ON c.id=d.clinic_id
WHERE e.resident_id=? ORDER BY e.queue_no DESC
""",
        user.id());
  }

  List<Map<String, Object>> inbox(Account user, UUID cursor, int size) {
    return db.queryForList(
        """
SELECT h.id,h.entry_id,h.to_state,h.changed_at,c.name FROM notification_inbox n
JOIN appointment_history h ON h.id=n.event_id JOIN appointment_entries e ON e.id=h.entry_id
JOIN vaccination_drives d ON d.id=e.drive_id JOIN clinics c ON c.id=d.clinic_id
WHERE n.resident_id=? AND (?::uuid IS NULL OR (h.changed_at,n.event_id)<
  (SELECT h2.changed_at,n2.event_id FROM notification_inbox n2 JOIN appointment_history h2 ON h2.id=n2.event_id WHERE n2.event_id=? AND n2.resident_id=?))
ORDER BY h.changed_at DESC,n.event_id DESC LIMIT ?
""",
        user.id(),
        cursor,
        cursor,
        user.id(),
        size + 1);
  }

  void requeue(Account operator, UUID event) {
    if (!db.queryForObject("SELECT requeue_failed_event(?,?)", Boolean.class, event, operator.id()))
      throw new ResponseStatusException(CONFLICT);
  }

  Map<String, Object> metrics() {
    return db.queryForMap(
        """
SELECT count(*) FILTER (WHERE published_at IS NULL) pending,
  count(*) FILTER (WHERE published_at IS NULL AND attempts>=8) failed,
  coalesce(extract(epoch FROM now()-min(created_at) FILTER (WHERE published_at IS NULL)),0)::int oldest_seconds,
  (SELECT count(*) FROM appointment_entries WHERE state='OFFERED') offered,
  (SELECT count(*) FROM appointment_entries WHERE state='WAITING') waiting,
  (SELECT count(*) FROM appointment_history WHERE from_state='OFFERED' AND to_state='CONFIRMED') recovered
FROM outbox_events
""");
  }
}
