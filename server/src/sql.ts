export const clinics = `
SELECT id,name,district,location,code,pin,address,region,kind FROM clinics
WHERE active AND concat_ws(' ',name,district,location,code,pin,region) ILIKE '%'||$1||'%'
AND ($2::uuid IS NULL OR (name,id)>(SELECT name,id FROM clinics WHERE id=$3))
ORDER BY name,id LIMIT $4`;

export const drives = `
SELECT d.*, c.name,c.location,c.district,c.code,c.pin,c.region,c.address,c.active, d.capacity-count(e.id) remaining,
d.published_at IS NOT NULL AND clock_timestamp()>=opens_at AND clock_timestamp()<cutoff_at AS open
FROM vaccination_drives d JOIN clinics c ON c.id=d.clinic_id
LEFT JOIN appointment_entries e ON e.drive_id=d.id AND e.state IN ('CHECKED_IN','OFFERED','CONFIRMED')
WHERE (($1='STAFF' AND d.clinic_id=$2) OR ($3='RESIDENT' AND c.active AND d.published_at IS NOT NULL AND starts_at>now()))
AND concat_ws(' ',name,district,location,code,pin,region) ILIKE '%'||$4||'%'
AND ($5::date IS NULL OR (starts_at AT TIME ZONE 'Asia/Kolkata')::date=$6)
AND ($7::uuid IS NULL OR (d.starts_at,d.id)<(SELECT starts_at,id FROM vaccination_drives
 WHERE id=$8 AND (($9='STAFF' AND clinic_id=$10) OR ($11='RESIDENT' AND published_at IS NOT NULL AND starts_at>now()))))
AND ($12::uuid IS NULL OR d.clinic_id=$12)
GROUP BY d.id,c.id ORDER BY d.starts_at DESC,d.id DESC LIMIT $13`;

export const create = `
INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at)
SELECT id,$2,$3,$4,$5 FROM clinics WHERE id=$1 AND active AND lock_member($6,$1) FOR SHARE RETURNING id`;

export const publish = `
UPDATE vaccination_drives SET published_at=clock_timestamp()
WHERE id=$1 AND clinic_id=$2 AND published_at IS NULL AND cutoff_at>clock_timestamp()
AND lock_member($3,$2) AND EXISTS(SELECT FROM clinics WHERE id=$2 AND active FOR SHARE)`;

export const page = `
WITH ranked AS (
  SELECT e.id,e.drive_id,e.state,e.created_at,e.expires_at,c.name,d.starts_at,e.queue_no,
    CASE WHEN state='WAITING' THEN row_number() OVER (PARTITION BY state ORDER BY queue_no) END AS position
  FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id
  JOIN clinics c ON c.id=d.clinic_id WHERE d.clinic_id=$1 AND d.id=$2
)
SELECT * FROM ranked WHERE queue_no<$3 AND id::text LIKE $4
ORDER BY queue_no DESC
LIMIT $5`;

export const entries = `
SELECT e.id,e.drive_id,e.state,e.created_at,e.expires_at,c.name,d.starts_at,
CASE WHEN state='WAITING' THEN (SELECT count(*) FROM appointment_entries w
  WHERE w.drive_id=e.drive_id AND w.state='WAITING' AND w.queue_no<=e.queue_no) END AS position
FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id JOIN clinics c ON c.id=d.clinic_id
WHERE e.resident_id=$1 ORDER BY e.queue_no DESC`;

export const inbox = `
SELECT h.id,h.entry_id,h.to_state,h.changed_at,c.name FROM notification_inbox n
JOIN appointment_history h ON h.id=n.event_id JOIN appointment_entries e ON e.id=h.entry_id
JOIN vaccination_drives d ON d.id=e.drive_id JOIN clinics c ON c.id=d.clinic_id
WHERE n.resident_id=$1 AND ($2::uuid IS NULL OR (h.changed_at,n.event_id)<
  (SELECT h2.changed_at,n2.event_id FROM notification_inbox n2 JOIN appointment_history h2 ON h2.id=n2.event_id WHERE n2.event_id=$3 AND n2.resident_id=$4))
ORDER BY h.changed_at DESC,n.event_id DESC LIMIT $5`;

export const metrics = `
SELECT count(*) FILTER (WHERE published_at IS NULL) pending,
  count(*) FILTER (WHERE published_at IS NULL AND attempts>=8) failed,
  coalesce(extract(epoch FROM now()-min(created_at) FILTER (WHERE published_at IS NULL)),0)::int oldest_seconds,
  (SELECT count(*) FROM appointment_entries WHERE state='OFFERED') offered,
  (SELECT count(*) FROM appointment_entries WHERE state='WAITING') waiting,
  (SELECT count(*) FROM appointment_history WHERE from_state='OFFERED' AND to_state='CONFIRMED') recovered
FROM outbox_events`;

export const occupied = `
SELECT count(*) FROM appointment_entries
WHERE drive_id=$1 AND state IN ('CONFIRMED','OFFERED','CHECKED_IN')`;

export const expire = `
UPDATE appointment_entries e SET state='EXPIRED', expires_at=NULL
FROM vaccination_drives d WHERE e.drive_id=d.id AND d.id=$1
AND e.state IN ('WAITING','OFFERED')
AND (e.expires_at<=clock_timestamp() OR d.cutoff_at<=clock_timestamp())`;

export const promote = `
UPDATE appointment_entries SET state='OFFERED',
  expires_at=least(d.cutoff_at,clock_timestamp()+$1 * interval '1 second')
FROM vaccination_drives d WHERE d.id=$2 AND clock_timestamp()<d.cutoff_at
AND appointment_entries.id IN (
    SELECT id FROM appointment_entries WHERE drive_id=$3 AND state='WAITING'
    ORDER BY queue_no LIMIT $4)`;

export const claim = `
INSERT INTO idempotency_requests(resident_id,request_key,drive_id)
VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`;

// Set the audit actor only after reconciliation. Consume the new entry via
// RETURNING so its original replay result is saved in the same round trip.
export const allocate = `
WITH booking AS (
  INSERT INTO appointment_entries(resident_id,drive_id,state)
  SELECT set_config('app.actor',$1::uuid::text,true)::uuid,id,$2
  FROM vaccination_drives WHERE id=$3 AND opens_at<=clock_timestamp()
    AND cutoff_at>clock_timestamp() AND lock_member($1,NULL)
  RETURNING id,resident_id,state
)
UPDATE idempotency_requests r SET entry_id=b.id,outcome=b.state FROM booking b
WHERE r.resident_id=b.resident_id AND r.request_key=$4 RETURNING b.id`;

export const scope = `
SELECT d.id FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id
WHERE e.id=$1 AND (($2 AND d.clinic_id=$3 AND lock_member($5,$3)) OR (NOT $4 AND e.resident_id=$5))`;

export const change = `
UPDATE appointment_entries e SET state=$1, expires_at=NULL FROM vaccination_drives d
WHERE e.id=$2 AND e.drive_id=d.id AND CASE $3
  WHEN 'check-in' THEN e.state='CONFIRMED' AND clock_timestamp()>=d.starts_at
  WHEN 'cancel' THEN e.state IN ('CONFIRMED','OFFERED','WAITING') AND clock_timestamp()<d.starts_at
        AND (e.expires_at IS NULL OR e.expires_at>clock_timestamp())
  ELSE e.state='OFFERED' AND e.expires_at>clock_timestamp() END`;

export const due = `
SELECT drive_id FROM appointment_entries WHERE state='OFFERED' AND expires_at<=now()
UNION
SELECT d.id FROM vaccination_drives d WHERE d.cutoff_at<=now()
  AND EXISTS (SELECT FROM appointment_entries e WHERE e.drive_id=d.id AND e.state='WAITING')
ORDER BY 1 LIMIT 100`;

export const heartbeat = `
UPDATE worker_heartbeat SET last_seen=clock_timestamp()
WHERE last_seen IS NULL OR last_seen < clock_timestamp() - interval '10 seconds'`;

export const lease = `
UPDATE outbox_events SET lease_id=$1, available_at=now()+interval '30 seconds',claims=claims+1
WHERE id=(SELECT id FROM outbox_events WHERE published_at IS NULL AND attempts<8
  AND available_at<=now() ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id`;

export const retry = `
UPDATE outbox_events SET lease_id=NULL, attempts=attempts+1,
available_at=now()+(power(2,attempts+1)+random())*interval '1 second'
WHERE id=$1 AND lease_id=$2`;

export const deliver = `
INSERT INTO notification_inbox(event_id,resident_id)
SELECT o.id,e.resident_id FROM outbox_events o JOIN appointment_history h ON h.id=o.id
JOIN appointment_entries e ON e.id=h.entry_id WHERE o.id=$1 ON CONFLICT DO NOTHING`;

export const sample = `
SELECT count(*) FILTER(WHERE state='CONFIRMED') confirmed,
  count(*) FILTER(WHERE state='EXPIRED') expired,
  (SELECT case when last_seen is null then -1
    else greatest(0,extract(epoch FROM clock_timestamp()-last_seen)) end
    FROM worker_heartbeat) worker_age_seconds,
  (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock') lock_waiters
FROM appointment_entries`;

export const limit = `
INSERT INTO login_limits(bucket) VALUES ($1)
ON CONFLICT(bucket) DO UPDATE SET
  attempts=CASE WHEN login_limits.started_at<=statement_timestamp()-interval '1 minute'
    THEN 1 ELSE login_limits.attempts+1 END,
  started_at=CASE WHEN login_limits.started_at<=statement_timestamp()-interval '1 minute'
    THEN statement_timestamp() ELSE login_limits.started_at END
WHERE login_limits.attempts<$2 OR login_limits.started_at<=statement_timestamp()-interval '1 minute'`;
