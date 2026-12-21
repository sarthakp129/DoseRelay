CREATE TABLE accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 login text UNIQUE NOT NULL,
 password_hash text NOT NULL,
 role text NOT NULL CHECK(role IN ('RESIDENT','STAFF','OPERATOR')),
 clinic_id uuid REFERENCES clinics,
 CHECK ((role='STAFF') = (clinic_id IS NOT NULL))
);
CREATE TABLE vaccination_drives (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 clinic_id uuid NOT NULL REFERENCES clinics,
 capacity int NOT NULL CHECK(capacity BETWEEN 1 AND 10000),
 opens_at timestamptz NOT NULL,
 cutoff_at timestamptz NOT NULL,
 starts_at timestamptz NOT NULL,
 published_at timestamptz,
 CHECK (opens_at < cutoff_at AND cutoff_at <= starts_at)
);
CREATE INDEX drive_schedule ON vaccination_drives(clinic_id, starts_at);
CREATE TABLE appointment_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 drive_id uuid NOT NULL REFERENCES vaccination_drives,
 resident_id uuid NOT NULL REFERENCES accounts,
 queue_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 state text NOT NULL CHECK(state IN ('CONFIRMED','OFFERED','WAITING','CANCELLED','EXPIRED','CHECKED_IN')),
 expires_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((state='OFFERED') = (expires_at IS NOT NULL))
);
CREATE UNIQUE INDEX single_active ON appointment_entries(resident_id,drive_id)
 WHERE state NOT IN ('CANCELLED','EXPIRED');
CREATE INDEX allocation_count ON appointment_entries(drive_id,state,queue_no);
CREATE INDEX due_offer ON appointment_entries(expires_at) WHERE state='OFFERED';
CREATE TABLE idempotency_requests (
 resident_id uuid REFERENCES accounts,
 request_key uuid,
 drive_id uuid NOT NULL,
 entry_id uuid REFERENCES appointment_entries,
 outcome text,
 PRIMARY KEY(resident_id, request_key)
);
CREATE TABLE appointment_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 entry_id uuid NOT NULL REFERENCES appointment_entries,
 actor_id uuid REFERENCES accounts,
 from_state text,
 to_state text NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX transitions ON appointment_history(entry_id,changed_at);
CREATE TABLE outbox_events (
 id uuid PRIMARY KEY REFERENCES appointment_history,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 published_at timestamptz,
 lease_id uuid,
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 attempts int NOT NULL DEFAULT 0
);
CREATE INDEX ready_events ON outbox_events(available_at) WHERE published_at IS NULL;
CREATE TABLE notification_inbox (
 event_id uuid PRIMARY KEY REFERENCES outbox_events,
 resident_id uuid NOT NULL REFERENCES accounts,
 delivered_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX inbox_recent ON notification_inbox(resident_id, delivered_at DESC);

CREATE FUNCTION audit_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event uuid := gen_random_uuid();
BEGIN
 INSERT INTO appointment_history(id,entry_id,actor_id,from_state,to_state)
 VALUES (event,NEW.id,nullif(current_setting('app.actor',true),'')::uuid,OLD.state,NEW.state);
 INSERT INTO outbox_events(id) VALUES(event);
 RETURN NEW;
END $$;
CREATE TRIGGER record_transition AFTER INSERT OR UPDATE OF state ON appointment_entries
 FOR EACH ROW EXECUTE FUNCTION audit_entry();
