import { afterAll, expect, test, vi } from "vitest";
import request from "supertest";
import { app, store } from "../src/app.js";
import { prisma } from "../src/auth.js";
import { close, db, writers } from "../src/db.js";
import { book, change } from "../src/allocation.js";
import { summary, list } from "../src/directory.js";
import pg from "pg";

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
const residents = (
  await db.query(
    "SELECT id,login,role,clinic_id clinic FROM accounts WHERE role='RESIDENT' ORDER BY login",
  )
).rows;
const [a, b, d] = residents;
const staff = (
  await db.query(
    "SELECT id,login,role,clinic_id clinic FROM accounts WHERE login='staff1'",
  )
).rows[0];
async function drive(capacity = 1) {
  return (
    await db.query(
      "INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at) VALUES($1,$2,now()-interval '1h',now()+interval '1h',now()+interval '2h',now()) RETURNING id",
      [staff.clinic, capacity],
    )
  ).rows[0].id;
}
afterAll(async () => {
  await store.close();
  await prisma.$disconnect();
  await close();
  await owner.end();
});

test("authentication, CSRF, ownership and logout", async () => {
  const agent = request.agent(app);
  await agent.get("/api/v1/me").expect(401);
  await agent.post("/api/v1/session").expect(403);
  const token = async () =>
    (await agent.get("/api/v1/csrf").expect(200)).body.token;
  const loginToken = await token();
  await agent
    .post("/api/v1/session")
    .type("form")
    .send({
      username: a.login,
      password: process.env.DEMO_PASSWORD,
      _csrf: loginToken,
    })
    .expect(204);
  await agent
    .get("/api/v1/me")
    .expect(200)
    .expect((r) => expect(r.body.password_hash).toBeUndefined());
  await agent.get("/api/v1/ops/summary").expect(403);
  const logoutToken = await token();
  await agent
    .delete("/api/v1/session")
    .set("X-CSRF-TOKEN", logoutToken)
    .expect(204);
  await agent.get("/api/v1/me").expect(401);
});
test.each([
  [100, 1],
  [500, 100],
])("%i requests for %i seats", async (n, seats) => {
  const id = await drive(seats);
  const entries = await Promise.all(
    residents.slice(0, n).map((u) => book(u.id, id, crypto.randomUUID())),
  );
  expect(entries.filter((e) => e.state === "CONFIRMED")).toHaveLength(seats);
  expect(entries.filter((e) => e.state === "WAITING")).toHaveLength(n - seats);
  const page = await summary(staff, id, { size: 2 });
  expect(page.total).toBe(n);
  expect(page.items.map((r) => r.position)).toEqual([n - seats, n - seats - 1]);
});
test("replay original outcome, restrict re-use and guard direct writes", async () => {
  const id = await drive(),
    key = crypto.randomUUID();
  const results = await Promise.all(
    Array.from({ length: 20 }, () => book(a.id, id, key)),
  );
  expect(new Set(results.map((e) => e.id)).size).toBe(1);
  await expect(book(a.id, await drive(), key)).rejects.toMatchObject({
    status: 409,
  });
  await expect(book(a.id, id, crypto.randomUUID())).rejects.toMatchObject({
    code: "23505",
  });
  await expect(
    db.query(
      "INSERT INTO appointment_entries(resident_id,drive_id,state) VALUES($1,$2,'CONFIRMED')",
      [b.id, id],
    ),
  ).rejects.toMatchObject({ code: "23514" });
  await change(a, results[0].id, "cancel");
  expect(await book(a.id, id, key)).toEqual(results[0]);
});
test("cancellation is atomic, FIFO and deadlines survive races", async () => {
  const id = await drive();
  const [first, second, third] = [
    await book(a.id, id, crypto.randomUUID()),
    await book(b.id, id, crypto.randomUUID()),
    await book(d.id, id, crypto.randomUUID()),
  ];
  const cancels = await Promise.allSettled([
    change(a, first.id, "cancel"),
    change(a, first.id, "cancel"),
  ]);
  expect(cancels.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    (
      await db.query("SELECT state FROM appointment_entries WHERE id=$1", [
        second.id,
      ])
    ).rows[0].state,
  ).toBe("OFFERED");
  await owner.query(
    "UPDATE appointment_entries SET expires_at=now()-interval '1s' WHERE id=$1",
    [second.id],
  );
  await expect(change(b, second.id, "accept")).rejects.toMatchObject({
    status: 409,
  });
  expect((await book(residents[3].id, id, crypto.randomUUID())).state).toBe(
    "WAITING",
  );
  expect((await change(d, third.id, "accept")).state).toBe("CONFIRMED");
  await expect(change(staff, third.id, "check-in")).rejects.toMatchObject({
    status: 409,
  });
});
test("keysets with identical names and times", async () => {
  await owner.query(
    "INSERT INTO clinics(name,district,location) SELECT 'Tie','Demo','Demo' FROM generate_series(1,150)",
  );
  await owner.query(
    "INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at) SELECT $1,1,now(),now()+interval '1h',now()+interval '2h',now() FROM generate_series(1,150)",
    [staff.clinic],
  );
  for (const name of ["clinics", "drives"] as const) {
    const q = name === "clinics" ? "Tie" : "Willow";
    const first = await list(name, a, { q });
    const next = await list(name, a, { q, cursor: first.next });
    expect(first.items).toHaveLength(100);
    expect(next.items.length).toBeGreaterThanOrEqual(50);
    expect(new Set([...first.items, ...next.items].map((i) => i.id)).size).toBe(
      100 + next.items.length,
    );
  }
});

test("accept opaque Java UUID keys while enforcing clinic scope at check-in", async () => {
  const id = await drive();
  const agent = request.agent(app);
  const token = async () => (await agent.get("/api/v1/csrf")).body.token;
  const csrf = await token();
  await agent
    .post("/api/v1/session")
    .type("form")
    .send({
      username: b.login,
      password: process.env.DEMO_PASSWORD,
      _csrf: csrf,
    })
    .expect(204);
  const headers = {
    "X-CSRF-TOKEN": await token(),
    "Idempotency-Key": "f1234567-1234-fabc-0123-123456789abc",
  };
  const response = await agent
    .post("/api/v1/entries")
    .set(headers)
    .send({ driveId: id })
    .expect(201);
  const retried = await agent
    .post("/api/v1/entries")
    .set(headers)
    .send({ driveId: id })
    .expect(201);
  expect(retried.body).toEqual(response.body);
  const foreign = (
    await db.query(
      "SELECT id,role,login,clinic_id clinic FROM accounts WHERE login='staff2'",
    )
  ).rows[0];
  await owner.query(
    "UPDATE vaccination_drives SET opens_at=now()-interval '1h',cutoff_at=now()-interval '1 minute',starts_at=now() WHERE id=$1",
    [id],
  );
  await expect(
    change(foreign, response.body.id, "check-in"),
  ).rejects.toMatchObject({ status: 404 });
  expect((await change(staff, response.body.id, "check-in")).state).toBe(
    "CHECKED_IN",
  );
});
test("a database trigger rejects a concurrent attempt to bypass the last-seat lock", async () => {
  const id = await drive();
  const attempts = await Promise.allSettled(
    [a, b].map((user) =>
      db.query(
        "INSERT INTO appointment_entries(resident_id,drive_id,state) VALUES($1,$2,'CONFIRMED')",
        [user.id, id],
      ),
    ),
  );
  expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(attempts.find((r) => r.status === "rejected")).toMatchObject({
    reason: { code: "23514" },
  });
});
test("staff pages are bounded and the last waiter keeps global position 20000", async () => {
  const id = await drive();
  await owner.query(
    `WITH fixture AS (
 INSERT INTO accounts(login,password_hash,role)
 SELECT 'rankfixture'||i,'disabled','RESIDENT' FROM generate_series(1,20000) i RETURNING id)
 INSERT INTO appointment_entries(resident_id,drive_id,state) SELECT id,$1,'WAITING' FROM fixture`,
    [id],
  );
  const start = performance.now();
  const page = await summary(staff, id, {});
  const ms = performance.now() - start;
  expect(page.total).toBe(20000);
  expect(page.items).toHaveLength(100);
  expect(page.items[0].position).toBe(20000);
  expect(ms).toBeLessThan(2000);
  expect(
    (await summary(staff, id, { cursor: page.nextCursor })).items[0].position,
  ).toBe(19900);
});
test("inbox cursor resolves timestamp ties and never returns foreign messages", async () => {
  const id = await drive();
  await owner.query(
    "INSERT INTO appointment_entries(resident_id,drive_id,state) SELECT $1,$2,'CANCELLED' FROM generate_series(1,150)",
    [d.id, id],
  );
  await owner.query(
    "UPDATE appointment_history h SET changed_at=now()+interval '1 day' FROM appointment_entries e WHERE h.entry_id=e.id AND e.drive_id=$1",
    [id],
  );
  await owner.query(
    "INSERT INTO notification_inbox(event_id,resident_id) SELECT h.id,e.resident_id FROM appointment_entries e JOIN appointment_history h ON h.entry_id=e.id WHERE e.drive_id=$1",
    [id],
  );
  const page = await list("inbox", d, {});
  expect(page.items).toHaveLength(100);
  const rest = await list("inbox", d, { cursor: page.next });
  expect(rest.items.length).toBeGreaterThanOrEqual(50);
  expect(new Set([...page.items, ...rest.items].map((m) => m.id)).size).toBe(
    100 + rest.items.length,
  );
  expect((await list("inbox", a, { cursor: page.next })).items).toEqual([]);
});

const adminPath = "/api/v1/admin";
const clinicForm = {
  code: "ELM-001",
  name: "Elm Demo",
  district: "Demo",
  location: "Town",
  region: "Punjab",
  address: "Demo Street",
  pin: "144411",
  kind: "University",
};
const driveForm = {
  capacity: 2,
  opens: new Date(Date.now() - 60000).toISOString(),
  cutoff: new Date(Date.now() + 3600000).toISOString(),
  start: new Date(Date.now() + 7200000).toISOString(),
};
async function session(username: string, password: string) {
  const client = request.agent(app);
  const csrf = async () =>
    (await client.get("/api/v1/csrf").expect(200)).body.token;
  const beforeLogin = await csrf();
  await client
    .post("/api/v1/session")
    .send({ username, password })
    .set("X-CSRF-TOKEN", beforeLogin)
    .expect(204);
  return { client, headers: { "X-CSRF-TOKEN": await csrf() } };
}
async function adminSession() {
  return session("admin", process.env.ADMIN_PASSWORD!);
}

test("guest signup accepts only resident credentials, canonicalizes aliases and rejects duplicate registrations", async () => {
  const guest = request.agent(app);
  const url = "/api/v1/residents";
  const credentials = {
    username: "Test_Account",
    password: crypto.randomUUID(),
  };
  await guest.post(url).send(credentials).expect(403);
  const csrf = (await guest.get("/api/v1/csrf")).body.token;
  const send = (extra = {}) =>
    guest
      .post(url)
      .send({ ...credentials, ...extra })
      .set("X-CSRF-TOKEN", csrf);
  for (const role of ["STAFF", "ADMIN", "OPERATOR"])
    await send({ role }).expect(400);
  await send({ clinic: staff.clinic }).expect(400);
  await send({ password: "short" }).expect(400);
  await send({ password: "é".repeat(40) }).expect(400);
  const pair = await Promise.all([send(), send({ username: "test_account" })]);
  expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
  const { client, headers } = await session(
    "test_account",
    credentials.password,
  );
  const { body } = await client.get("/api/v1/me").expect(200);
  expect(body).toMatchObject({ role: "RESIDENT", clinic: null });
  expect(body.password_hash).toBeUndefined();
  await client.post(url).set(headers).send(credentials).expect(403);
  const {
    rows: [record],
  } = await db.query("SELECT password_hash FROM accounts WHERE id=$1", [
    body.id,
  ]);
  expect(record.password_hash).toMatch(/^\$2[ab]\$12\$/);
});
test("admin routes reject other roles, protected identities, direct account creation and audit edits", async () => {
  await request(app)
    .get(adminPath + "/accounts")
    .expect(401);
  for (const [login, pw] of [
    ["operator", process.env.OPERATOR_PASSWORD!],
    ["staff1", process.env.STAFF_PASSWORD!],
    ["resident1", process.env.DEMO_PASSWORD!],
  ]) {
    const { client, headers } = await session(login, pw);
    await client.get(adminPath + "/accounts").expect(403);
    await client
      .post(adminPath + "/hospitals")
      .set(headers)
      .send(clinicForm)
      .expect(403);
    await client
      .patch(adminPath + "/accounts/" + staff.id)
      .set(headers)
      .send({ active: false })
      .expect(403);
  }
  const { client, headers } = await adminSession();
  await client
    .post(adminPath + "/hospitals")
    .send(clinicForm)
    .expect(403);
  for (const path of ["/me/entries", "/ops/summary", "/drives"])
    await client.get("/api/v1" + path).expect(403);
  await client.post("/api/v1/drives").set(headers).send(driveForm).expect(403);
  for (const { id } of (
    await db.query("SELECT id FROM accounts WHERE role IN ('ADMIN','OPERATOR')")
  ).rows)
    await client
      .patch(adminPath + "/accounts/" + id)
      .set(headers)
      .send({ active: false })
      .expect(409);
  await expect(
    db.query("DELETE FROM admin_history WHERE false"),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    db.query("SELECT create_member($1,'badstaff','irrelevant',$2)", [
      a.id,
      staff.clinic,
    ]),
  ).rejects.toMatchObject({ code: "42501" });
  const page = (await client.get(adminPath + "/accounts").expect(200)).body;
  expect(page.items).toHaveLength(20);
  expect(page.items[0]).not.toHaveProperty("password_hash");
  const more = (
    await client
      .get(adminPath + "/accounts")
      .query({ cursor: page.next })
      .expect(200)
  ).body;
  expect(new Set([...page.items, ...more.items].map((x) => x.id)).size).toBe(
    40,
  );
});
test("hospital onboarding, staff access revocation, publication guard and audit are consistent", async () => {
  const admin = await adminSession();
  const create = () =>
    admin.client
      .post(adminPath + "/hospitals")
      .set(admin.headers)
      .send(clinicForm);
  const { body: h } = await create().expect(201);
  await create().expect(409);
  const status = (active: boolean) =>
    admin.client
      .patch(adminPath + "/hospitals/" + h.id + "/status")
      .set(admin.headers)
      .send({ active });
  const { code, ...info } = clinicForm;
  await admin.client
    .put(adminPath + "/hospitals/" + h.id)
    .set(admin.headers)
    .send({ ...info, name: "New Elm Demo" })
    .expect(200);
  const login = { username: "elm_staff", password: crypto.randomUUID(), code };
  const add = () =>
    admin.client
      .post(adminPath + "/staff")
      .set(admin.headers)
      .send(login);
  await status(false).expect(204);
  await add().expect(422);
  expect((await list("clinics", a, { q: code })).items).toHaveLength(0);
  await status(true).expect(204);
  const { body: person } = await add().expect(201);
  const s = await session(login.username, login.password);
  const make = () =>
    s.client.post("/api/v1/drives").set(s.headers).send(driveForm);
  const { body: draft } = await make().expect(201);
  const publish = () =>
    s.client.post("/api/v1/drives/" + draft.id + "/publish").set(s.headers);
  await status(false).expect(204);
  await make().expect(409);
  await publish().expect(409);
  await status(true).expect(204);
  const [published, disabled] = await Promise.all([publish(), status(false)]);
  expect([published.status, disabled.status].sort()).toEqual([204, 409]);
  if (disabled.status === 204) {
    await status(true).expect(204);
    await publish().expect(204);
  }
  await status(false).expect(409);
  expect((await list("drives", a, { q: code })).items[0].name).toBe(
    "New Elm Demo",
  );
  const patch = (data: object) =>
    admin.client
      .patch(adminPath + "/accounts/" + person.id)
      .set(admin.headers)
      .send(data);
  await patch({ role: "ADMIN" }).expect(400);
  await patch({ active: false }).expect(204);
  await s.client.get("/api/v1/me").expect(401);
  await patch({ active: true }).expect(204);
  await s.client.get("/api/v1/me").expect(401);
  const restored = await session(login.username, login.password);
  const other = (
    await db.query("SELECT code FROM clinics WHERE id=$1", [staff.clinic])
  ).rows[0].code;
  await patch({ code: other }).expect(204);
  await restored.client.get("/api/v1/me").expect(401);
  const moved = await session(login.username, login.password);
  await moved.client.get("/api/v1/drives/" + draft.id + "/summary").expect(404);
  const history = (
    await admin.client
      .get(adminPath + "/history")
      .query({ q: login.username })
      .expect(200)
  ).body.items;
  expect(history.map((r: { action: string }) => r.action)).toEqual([
    "Assigned staff",
    "Enabled account",
    "Disabled account",
    "Created staff",
  ]);
  expect(JSON.stringify(history)).not.toContain(login.password);
});
test("residents cannot be stranded by disabling access and booking records retain the resident actor", async () => {
  const admin = await adminSession();
  const id = await drive();
  // The burst fixture already has a place in other future drives.
  const {
    rows: [person],
  } = await owner.query(
    "INSERT INTO accounts(login,password_hash,role) VALUES ('isolated_guest','disabled','RESIDENT') RETURNING id,login,role,clinic_id clinic",
  );
  const booked = await book(person.id, id, crypto.randomUUID());
  const {
    rows: [audit],
  } = await db.query(
    "SELECT actor_id FROM appointment_history WHERE entry_id=$1",
    [booked.id],
  );
  expect(audit.actor_id).toBe(person.id);
  const patch = (active: boolean) =>
    admin.client
      .patch(adminPath + "/accounts/" + person.id)
      .set(admin.headers)
      .send({ active });
  await patch(false).expect(409);
  await change(person, booked.id, "cancel");
  await patch(false).expect(204);
  await expect(book(person.id, id, crypto.randomUUID())).rejects.toMatchObject({
    status: 422,
  });
  await patch(true).expect(204);
});

test("writer admission retries one queued checkout only and never duplicates the entry", async () => {
  const id = await drive();
  const key = crypto.randomUUID();
  const timeout = new Error("timeout exceeded when trying to connect");
  const spy = vi.spyOn(writers, "connect");
  try {
    spy.mockRejectedValueOnce(timeout);
    const result = await book(a.id, id, key);
    expect(result.state).toBe("CONFIRMED");
    expect(spy).toHaveBeenCalledTimes(2);
    spy
      .mockClear()
      .mockRejectedValueOnce(timeout)
      .mockRejectedValueOnce(timeout);
    await expect(book(b.id, id, crypto.randomUUID())).rejects.toMatchObject({
      status: 503,
    });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(
      (
        await db.query("SELECT id FROM appointment_entries WHERE drive_id=$1", [
          id,
        ])
      ).rows,
    ).toEqual([{ id: result.id }]);
  } finally {
    spy.mockRestore();
  }
});
