CREATE TABLE login_limits (
  bucket text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts > 0)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON login_limits TO doserelay_api;
