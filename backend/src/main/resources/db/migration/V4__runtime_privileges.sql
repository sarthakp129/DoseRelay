-- One dedicated PostgreSQL cluster per demo. Refuse to adopt pre-existing roles.
CREATE ROLE doserelay_api LOGIN;
CREATE ROLE doserelay_worker LOGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO doserelay_api, doserelay_worker;

-- Trigger writes are atomic even though neither runtime can edit the audit log.
ALTER FUNCTION audit_entry() SECURITY DEFINER;
ALTER FUNCTION audit_entry() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION audit_entry() FROM PUBLIC;

-- A worker can lock a drive but must never be able to change its capacity.
CREATE FUNCTION lock_published_drive(drive uuid) RETURNS SETOF integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT capacity FROM vaccination_drives WHERE id=drive AND published_at IS NOT NULL FOR UPDATE
$$;
REVOKE ALL ON FUNCTION lock_published_drive(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lock_published_drive(uuid) TO doserelay_api, doserelay_worker;

GRANT SELECT ON vaccination_drives, appointment_entries, appointment_history,
 outbox_events, notification_inbox TO doserelay_api, doserelay_worker;
GRANT UPDATE (state,expires_at) ON appointment_entries TO doserelay_api, doserelay_worker;
GRANT SELECT ON accounts, clinics TO doserelay_api;
GRANT INSERT ON vaccination_drives, appointment_entries TO doserelay_api;
GRANT UPDATE (published_at) ON vaccination_drives TO doserelay_api;
GRANT SELECT, INSERT, UPDATE ON idempotency_requests TO doserelay_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON spring_session, spring_session_attributes TO doserelay_api;
GRANT UPDATE (lease_id,attempts,available_at,published_at) ON outbox_events TO doserelay_worker;
GRANT INSERT ON notification_inbox TO doserelay_worker;
