-- The service locks first. Also serialize writers that bypass the service.
-- NO KEY UPDATE is compatible with the parent key-share lock acquired by an FK.
CREATE FUNCTION assert_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  target uuid;
  seats integer;
BEGIN
  IF TG_TABLE_NAME='vaccination_drives' THEN target:=NEW.id;
  ELSE target:=NEW.drive_id;
  END IF;
  -- Under READ COMMITTED the second statement sees commits made while waiting.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Capacity writes require READ COMMITTED' USING ERRCODE='25000';
  END IF;
  SELECT capacity INTO seats FROM vaccination_drives WHERE id=target FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM appointment_entries
      WHERE drive_id=target AND state IN ('CONFIRMED','OFFERED','CHECKED_IN')) > seats THEN
    RAISE EXCEPTION 'Drive capacity exceeded' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION assert_capacity() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER check_occupied
AFTER INSERT OR UPDATE OF drive_id,state ON appointment_entries
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (NEW.state IN ('CONFIRMED','OFFERED','CHECKED_IN'))
EXECUTE FUNCTION assert_capacity();
CREATE CONSTRAINT TRIGGER check_resize
AFTER UPDATE OF capacity ON vaccination_drives
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (NEW.capacity<OLD.capacity)
EXECUTE FUNCTION assert_capacity();
