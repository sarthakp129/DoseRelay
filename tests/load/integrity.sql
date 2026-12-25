SELECT drive_id,state,count(*) FROM appointment_entries GROUP BY drive_id,state;
DO $$
BEGIN
 IF EXISTS (SELECT drive_id FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id
   WHERE state IN ('CONFIRMED','OFFERED','CHECKED_IN') GROUP BY drive_id,capacity HAVING count(*)>capacity)
 OR EXISTS (SELECT resident_id FROM appointment_entries WHERE state NOT IN ('CANCELLED','EXPIRED')
   GROUP BY resident_id,drive_id HAVING count(*)>1)
 OR EXISTS (SELECT 1 FROM appointment_history h LEFT JOIN outbox_events o ON h.id=o.id WHERE o.id IS NULL)
 THEN RAISE EXCEPTION 'Allocation integrity violation'; END IF;
END $$;
