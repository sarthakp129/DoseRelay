ALTER TABLE idempotency_requests ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX request_retention ON idempotency_requests(created_at);
-- A worker can only prune expired keys, never alter current replay results.
CREATE FUNCTION prune_request_keys() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM idempotency_requests WHERE ctid IN (
    SELECT ctid FROM idempotency_requests WHERE created_at<statement_timestamp()-interval '7 days'
    ORDER BY created_at LIMIT 1000 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;
REVOKE ALL ON FUNCTION prune_request_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prune_request_keys() TO doserelay_worker;

ALTER TABLE outbox_events ADD COLUMN claims bigint NOT NULL DEFAULT 0;
UPDATE outbox_events SET claims=attempts;
GRANT UPDATE(claims) ON outbox_events TO doserelay_worker;
CREATE TABLE outbox_requeues (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_id uuid NOT NULL REFERENCES outbox_events,
 operator_id uuid NOT NULL REFERENCES accounts,
 previous_attempts integer NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION requeue_failed_event(event uuid, actor uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE failures integer;
BEGIN
  IF NOT EXISTS(SELECT FROM accounts WHERE id=actor AND role='OPERATOR') THEN
    RETURN false;
  END IF;
  SELECT attempts INTO failures FROM outbox_events
    WHERE id=event AND attempts>=8 AND published_at IS NULL
      AND (lease_id IS NULL OR available_at<=clock_timestamp()) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE outbox_events SET attempts=0,lease_id=NULL,available_at=clock_timestamp()
    WHERE id=event;
  INSERT INTO outbox_requeues(event_id,operator_id,previous_attempts) VALUES(event,actor,failures);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION requeue_failed_event(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION requeue_failed_event(uuid,uuid) TO doserelay_api;
