import { afterAll, expect, test } from "vitest";
import pg from "pg";
process.env.APP_ROLE = "worker";
process.env.DB_PASSWORD = process.env.WORKER_DB_PASSWORD;
if (
  !/^drtest[a-f0-9]{12}$/.test(process.env.COMPOSE_PROJECT_NAME ?? "") ||
  process.env.PGPORT !== "15434"
)
  throw Error("Use scripts/node-test.sh");
const owner = new pg.Pool({
  host: "127.0.0.1",
  port: 15434,
  user: "doserelay",
  database: "doserelay",
  password: process.env.POSTGRES_PASSWORD,
});
const { db, close } = await import("../src/db.js");
const { publish, deliver, sweep } = await import("../src/delivery.js");
afterAll(async () => {
  await close();
  await owner.end();
});
test("worker cannot see credentials or sessions", async () => {
  for (const table of ["accounts", "node_session"])
    await expect(db.query("SELECT 1 FROM " + table)).rejects.toMatchObject({
      code: "42501",
    });
});
test("eight send failures, audited operator requeue, abandoned lease and duplicate delivery", async () => {
  const {
    rows: [drive],
  } = await owner.query(
    "SELECT id FROM vaccination_drives WHERE capacity=100 ORDER BY starts_at DESC LIMIT 1",
  );
  // Put one controlled event first regardless of file execution order.
  const {
    rows: [user],
  } = await owner.query("SELECT id FROM accounts WHERE login='resident1'");
  const id = (
    await owner.query(
      "INSERT INTO appointment_entries(resident_id,drive_id,state) VALUES($1,$2,'CANCELLED') RETURNING id",
      [user.id, drive.id],
    )
  ).rows[0].id;
  const event = (
    await owner.query("SELECT id FROM appointment_history WHERE entry_id=$1", [
      id,
    ])
  ).rows[0].id;
  const expedite = () =>
    owner.query(
      "UPDATE outbox_events SET available_at=now()-interval '1 day',lease_id=gen_random_uuid() WHERE id=$1",
      [event],
    );
  for (let i = 0; i < 8; i++) {
    await expedite();
    await publish(async (key) => {
      if (key !== event) throw Error("Unexpected event");
      throw Error("Queue down");
    });
  }
  expect(
    (
      await db.query("SELECT attempts,claims FROM outbox_events WHERE id=$1", [
        event,
      ])
    ).rows[0],
  ).toMatchObject({ attempts: 8, claims: "8" });
  const requeue = (login: string) =>
    owner.query(
      "SELECT requeue_failed_event($1,id) ok FROM accounts WHERE login=$2",
      [event, login],
    );
  expect((await requeue("resident1")).rows[0].ok).toBe(false);
  expect((await requeue("operator")).rows[0].ok).toBe(true);
  expect((await requeue("operator")).rows[0].ok).toBe(false);
  await expedite();
  await Promise.all([publish(), publish()]);
  await deliver(event);
  expect(
    (
      await db.query(
        "SELECT 1 FROM notification_inbox WHERE event_id=$1 AND resident_id=$2",
        [event, user.id],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await db.query(
        "SELECT 1 FROM outbox_events WHERE id=$1 AND published_at IS NOT NULL",
        [event],
      )
    ).rowCount,
  ).toBe(1);
  await expect(deliver(crypto.randomUUID())).rejects.toThrow("Unknown event");
  await sweep();
  expect(
    (await db.query("SELECT last_seen FROM worker_heartbeat")).rows[0]
      .last_seen,
  ).toBeTruthy();
});
test("worker only removes keys older than seven days", async () => {
  await owner.query(
    "INSERT INTO idempotency_requests(resident_id,request_key,drive_id,created_at) SELECT id,gen_random_uuid(),gen_random_uuid(),now()-interval '8 days' FROM accounts WHERE login='resident1'",
  );
  expect((await db.query("SELECT prune_request_keys() n")).rows[0].n).toBe(1);
  expect((await db.query("SELECT prune_request_keys() n")).rows[0].n).toBe(0);
});

test("the worker cannot provision staff, register users or inspect administration history", async () => {
  const {
    rows: [rights],
  } = await db.query(`
    SELECT has_function_privilege('create_member(uuid,text,text,uuid)','EXECUTE') AS provision,
           has_function_privilege('revise_member(uuid,uuid,boolean,uuid)','EXECUTE') AS revise,
           has_table_privilege('admin_history','SELECT') AS history,
           has_any_column_privilege('clinics','UPDATE') AS edit
  `);
  expect(rights).toEqual({
    provision: false,
    revise: false,
    history: false,
    edit: false,
  });
});
