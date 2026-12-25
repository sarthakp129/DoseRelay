-- One shared timestamp answers whether any worker recently completed a sweep.
CREATE TABLE worker_heartbeat (
 singleton boolean PRIMARY KEY CHECK (singleton),
 last_seen timestamptz
);
INSERT INTO worker_heartbeat(singleton) VALUES (true);
GRANT SELECT ON worker_heartbeat TO doserelay_api, doserelay_worker;
GRANT UPDATE(last_seen) ON worker_heartbeat TO doserelay_worker;
