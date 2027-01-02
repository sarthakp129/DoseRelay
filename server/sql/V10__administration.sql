-- Hospital is the portal label for a clinic. Preserve all existing IDs and bookings.
ALTER TABLE clinics
  ADD COLUMN code text NOT NULL UNIQUE DEFAULT ('H-' || upper(left(gen_random_uuid()::text,8))),
  ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN region text,
  ADD COLUMN address text,
  ADD COLUMN pin text CHECK (pin ~ '^[1-9][0-9]{5}$'),
  ADD COLUMN kind text;

ALTER TABLE accounts DROP CONSTRAINT accounts_role_check,
  ADD CONSTRAINT accounts_role_check CHECK (role IN ('ADMIN','RESIDENT','STAFF','OPERATOR')),
  ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN revision integer NOT NULL DEFAULT 0,
  ADD COLUMN seeded boolean NOT NULL DEFAULT false;
-- Before V10 the migrator provisioned the only demo logins.
UPDATE accounts SET seeded=true WHERE login IN ('staff1','staff2','operator')
 OR (role='RESIDENT' AND login ~ '^resident[1-9][0-9]*$');
CREATE INDEX staff_by_clinic ON accounts(clinic_id) WHERE role='STAFF';

CREATE TABLE admin_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES accounts,
  action text NOT NULL,
  subject text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT, INSERT (actor_id,action,subject) ON admin_history TO doserelay_api;
GRANT INSERT (code,name,district,location,region,address,pin,kind),
 UPDATE (name,district,location,region,address,pin,kind,active) ON clinics TO doserelay_api;

-- API still cannot directly insert accounts, change hashes or grant roles.
CREATE FUNCTION create_member(actor uuid, username text, hash text, hospital uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE member uuid;
BEGIN
  IF hospital IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM accounts WHERE id=actor AND active AND role='ADMIN') THEN
      RAISE EXCEPTION 'Admin required' USING ERRCODE='42501';
    END IF;
    PERFORM 1 FROM clinics WHERE id=hospital AND active FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO accounts(login,password_hash,role,clinic_id)
  VALUES (username,hash,CASE WHEN hospital IS NULL THEN 'RESIDENT' ELSE 'STAFF' END,hospital)
  RETURNING id INTO member;
  RETURN member;
END $$;

-- Public registration cannot set a role. Privileged changes are limited to
-- staff assignment OR enable/disable. Revision invalidates old sessions even
-- if the same account is later enabled again.
CREATE FUNCTION revise_member(actor uuid, member uuid, enabled boolean, hospital uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target accounts%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id=actor AND role='ADMIN' AND active) THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO target FROM accounts WHERE id=member AND role IN ('RESIDENT','STAFF') FOR UPDATE;
  IF NOT FOUND OR num_nonnulls(enabled,hospital)<>1 THEN RETURN NULL; END IF;
  IF hospital IS NOT NULL THEN
    IF target.role<>'STAFF' OR target.clinic_id=hospital THEN RETURN NULL; END IF;
    PERFORM 1 FROM clinics WHERE id=hospital AND active FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE
    IF target.active=enabled THEN RETURN NULL; END IF;
    IF NOT enabled AND target.role='RESIDENT' AND EXISTS (
      SELECT 1 FROM appointment_entries e JOIN vaccination_drives d ON d.id=e.drive_id
      WHERE e.resident_id=member AND e.state IN ('WAITING','OFFERED','CONFIRMED')
        AND d.starts_at>clock_timestamp()
    ) THEN RETURN NULL; END IF;
  END IF;
  UPDATE accounts SET active=coalesce(enabled,active), clinic_id=coalesce(hospital,clinic_id),
    revision=revision+1 WHERE id=member;
  RETURN target.login;
END $$;

-- Hold the membership through the write, so an in-flight request cannot book
-- after suspension or publish to the previous clinic after reassignment.
CREATE FUNCTION lock_member(member uuid, hospital uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT true FROM accounts WHERE id=member AND active
  AND ((hospital IS NULL AND role='RESIDENT') OR (role='STAFF' AND clinic_id=hospital))
  FOR SHARE
$$;
REVOKE ALL ON FUNCTION create_member(uuid,text,text,uuid), revise_member(uuid,uuid,boolean,uuid),
 lock_member(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_member(uuid,text,text,uuid), revise_member(uuid,uuid,boolean,uuid),
 lock_member(uuid,uuid) TO doserelay_api;
