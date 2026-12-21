DO $$
BEGIN
 IF has_table_privilege('doserelay_api','accounts','INSERT')
 OR has_table_privilege('doserelay_worker','accounts','SELECT')
 OR has_table_privilege('doserelay_worker','spring_session','SELECT')
 OR has_table_privilege('doserelay_worker','vaccination_drives','UPDATE')
 OR has_table_privilege('doserelay_api','outbox_events','UPDATE')
 OR has_table_privilege('doserelay_api','appointment_history','DELETE')
 OR has_schema_privilege('doserelay_api','public','CREATE')
 OR has_schema_privilege('doserelay_worker','public','CREATE')
 THEN RAISE EXCEPTION 'Unexpected runtime privilege'; END IF;
END $$;
