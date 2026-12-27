CREATE TABLE node_session (
  sid varchar PRIMARY KEY,
  sess json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX node_session_expiry ON node_session(expire);
GRANT SELECT, INSERT, UPDATE, DELETE ON node_session TO doserelay_api;
