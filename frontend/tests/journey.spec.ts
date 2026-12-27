import { execFileSync } from "node:child_process";
import { test, expect, type APIRequestContext } from "@playwright/test";

const api = "http://127.0.0.1:18090/api/v1";
const replica = "http://127.0.0.1:18091/api/v1";
async function login(client: APIRequestContext, username: string) {
  const token = async () =>
    (await (await client.get(api + "/csrf")).json()).token;
  const res = await client.post(api + "/session", {
    form: {
      username,
      password: username.startsWith("staff")
        ? process.env.STAFF_PASSWORD!
        : username === "operator"
          ? process.env.OPERATOR_PASSWORD!
          : process.env.DEMO_PASSWORD!,
      _csrf: await token(),
    },
  });
  expect(res.status()).toBe(204);
  return { "X-CSRF-TOKEN": await token() };
}

test("replicas share sessions, enforce ownership, replay bookings and deliver offers", async ({
  request,
  playwright,
}) => {
  expect((await request.get(api + "/me")).status()).toBe(401);
  const headers = await login(request, "resident1");
  expect((await request.get(replica + "/me")).status()).toBe(200);
  const drives = await (await request.get(api + "/drives?q=Willow")).json();
  const data = { driveId: drives[0].id };
  expect((await request.post(api + "/entries", { data })).status()).toBe(403);
  expect(
    (await request.post(api + "/drives", { headers, data })).status(),
  ).toBe(403);
  const key = crypto.randomUUID();
  const booking = { headers: { ...headers, "Idempotency-Key": key }, data };
  const results = await Promise.all(
    [api, replica].map((base) => request.post(base + "/entries", booking)),
  );
  for (const res of results) expect(res.status()).toBe(201);
  const first = await results[0].json();
  expect(first.state).toBe("CONFIRMED");
  expect(await results[1].json()).toEqual(first);
  const other = await playwright.request.newContext();
  const second = await login(other, "resident2");
  const waiting = await (
    await other.post(replica + "/entries", {
      headers: { ...second, "Idempotency-Key": key },
      data,
    })
  ).json();
  expect(waiting.state).toBe("WAITING");
  const cancel = api + "/entries/" + first.id + "/cancel";
  expect((await other.post(cancel, { headers: second })).status()).toBe(404);
  expect((await request.post(cancel, { headers })).status()).toBe(200);
  expect(
    (
      await other.post(replica + "/entries/" + waiting.id + "/accept", {
        headers: second,
      })
    ).status(),
  ).toBe(200);
  await expect
    .poll(
      async () => (await (await other.get(api + "/me/inbox")).json()).length,
      { timeout: 12000 },
    )
    .toBe(3);
  expect((await request.delete(api + "/session", { headers })).status()).toBe(
    204,
  );
  expect((await request.get(replica + "/me")).status()).toBe(401);
  await other.dispose();
});

test("staff can publish only at their own clinic", async ({
  request,
  playwright,
}) => {
  const headers = await login(request, "staff1");
  const date = (hours: number) =>
    new Date(Date.now() + hours * 3600000).toISOString();
  const created = await request.post(api + "/drives", {
    headers,
    data: { capacity: 10, opens: date(-1), cutoff: date(1), start: date(2) },
  });
  expect(created.status()).toBe(201);
  const path = api + "/drives/" + (await created.json()).id;
  const other = await playwright.request.newContext();
  const foreign = await login(other, "staff2");
  expect(
    (await other.post(path + "/publish", { headers: foreign })).status(),
  ).toBe(409);
  expect((await other.get(path + "/summary")).status()).toBe(404);
  expect((await request.post(path + "/publish", { headers })).status()).toBe(
    204,
  );
  await other.dispose();
});

test("operator sees real metrics without resident access", async ({
  request,
}) => {
  await login(request, "operator");
  const spec = await request.get(api.replace("/api/v1", "/v3/api-docs"));
  expect(spec.status()).toBe(200);
  expect((await spec.json()).paths["/api/v1/entries"].post).toBeTruthy();
  expect((await request.get(api + "/ops/summary")).status()).toBe(200);
  expect((await request.get(api + "/ops/prometheus")).status()).toBe(200);
  await expect
    .poll(
      async () => {
        const metrics = await (
          await request.get(api + "/ops/prometheus")
        ).text();
        const age = Number(
          metrics.match(/^doserelay_worker_age_seconds (\S+)/m)?.[1],
        );
        return age >= 0 && age < 45;
      },
      { timeout: 30000 },
    )
    .toBe(true);
  expect((await request.get(api + "/me/entries")).status()).toBe(403);
});

test("resident books, reloads history and cancels from mobile", async ({
  page,
}) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await page.getByLabel("Demo account").fill("resident3");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD!);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Sign in");
  await page.getByLabel("Clinic or district").fill("Lakeview");
  await click("Search");
  await expect(page.getByText("Willow Health Centre")).toHaveCount(0);
  await click("Book appointment");
  await expect(page.getByText("CONFIRMED", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Appointments" }).click();
  await expect(page).toHaveURL(/#\/appointments$/);
  await click("Cancel");
  await expect(page.getByText("CANCELLED", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await click("Sign out");
  await expect(page.getByLabel("Demo account")).toBeVisible();
});

test("worker expires unaccepted offers without booking traffic", async ({
  request,
  playwright,
}) => {
  const staff = await login(request, "staff2");
  const date = (hours: number) =>
    new Date(Date.now() + hours * 3600000).toISOString();
  const created = await request.post(api + "/drives", {
    headers: staff,
    data: { capacity: 1, opens: date(-1), cutoff: date(2), start: date(3) },
  });
  expect(created.status()).toBe(201);
  const driveId = (await created.json()).id;
  expect(
    (
      await request.post(api + "/drives/" + driveId + "/publish", {
        headers: staff,
      })
    ).status(),
  ).toBe(204);
  const users = [];
  for (const name of ["resident4", "resident5", "resident6"]) {
    const client = await playwright.request.newContext();
    const headers = await login(client, name);
    const booking = await client.post(api + "/entries", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { driveId },
    });
    expect(booking.status()).toBe(201);
    users.push({ client, headers, entry: (await booking.json()).id });
  }
  const [a, b, c] = users;
  const action = (u: typeof a, op: string) =>
    u.client.post(replica + "/entries/" + u.entry + "/" + op, {
      headers: u.headers,
    });
  const state = async (u: typeof a) =>
    (await (await u.client.get(api + "/me/entries")).json())[0].state;
  expect((await action(a, "cancel")).status()).toBe(200);
  expect(await state(b)).toBe("OFFERED");
  expect(await state(c)).toBe("WAITING");
  await expect.poll(() => state(c), { timeout: 14000 }).toBe("OFFERED");
  expect(await state(b)).toBe("EXPIRED");
  expect((await action(b, "accept")).status()).toBe(409);
  expect((await action(c, "decline")).status()).toBe(200);
  for (const u of users) await u.client.dispose();
});

test("staff creates, publishes and checks in a resident using the portal", async ({
  page,
  request,
}) => {
  const project = process.env.COMPOSE_PROJECT_NAME ?? "";
  if (!/^drtest[a-f0-9]{12}$/.test(project)) throw Error("Use scripts/e2e.sh");
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Demo account").fill("staff1");
  await page.getByLabel("Password").fill(process.env.STAFF_PASSWORD!);
  await click("Sign in");
  await page.getByRole("tab", { name: "Create drive" }).click();
  const ist = (h: number) =>
    new Date(Date.now() + (h + 5.5) * 3600000).toISOString().slice(0, 16);
  await page.getByLabel("Capacity").fill("42");
  await page.getByLabel("Booking opens").fill(ist(-1));
  await page.getByLabel("Booking closes").fill(ist(2));
  await page.getByLabel("Drive starts").fill(ist(3));
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/drives") && r.request().method() === "POST",
  );
  await click("Save draft");
  const driveId = (await (await response).json()).id;
  if (!/^[0-9a-f-]{36}$/.test(driveId)) throw Error("Invalid drive");
  const drive = page.locator("article").filter({ hasText: "of 42 free" });
  await drive.getByRole("button", { name: "Publish" }).click();
  await expect(drive.getByRole("button", { name: "Manage" })).toBeVisible();
  const headers = await login(request, "resident7");
  const booking = await request.post(api + "/entries", {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    data: { driveId },
  });
  expect(booking.status()).toBe(201);
  const entry = (await booking.json()).id;
  // Move only this synthetic drive past its scheduled start in the isolated DB.
  execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "exec",
      "-T",
      "db",
      "psql",
      "-U",
      "doserelay",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "INSERT INTO appointment_entries(resident_id,drive_id,state) SELECT id,'" +
        driveId +
        "','CANCELLED' FROM accounts WHERE role='RESIDENT' AND login<>'resident7' LIMIT 100; " +
        "UPDATE vaccination_drives SET cutoff_at=now()-interval '2 minutes',starts_at=now()-interval '1 minute' WHERE id='" +
        driveId +
        "'",
    ],
    { cwd: ".." },
  );
  await drive.getByRole("button", { name: "Manage" }).click();
  await expect(page.getByText(/101 records/)).toBeVisible();
  await expect(page.getByText(entry)).toHaveCount(0);
  await click("Next");
  await expect(page.getByText(entry)).toBeVisible();
  await click("Previous");
  await expect(page.getByText(entry)).toHaveCount(0);
  await page
    .getByLabel("Search reference")
    .fill("DR-" + entry.slice(0, 8).toUpperCase());
  await expect(
    page.getByText("DR-" + entry.slice(0, 8).toUpperCase(), { exact: true }),
  ).toBeVisible();
  await click("Check-in");
  await expect(
    page.locator("article").filter({ hasText: entry }),
  ).toContainText("CHECKED IN");
  await click("Sign out");
  await page.getByLabel("Demo account").fill("operator");
  await page.getByLabel("Password").fill(process.env.OPERATOR_PASSWORD!);
  await click("Sign in");
  await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();
  await expect(page.getByText("RECOVERED", { exact: true })).toBeVisible();
});

test("direct API security and cross-replica login limits", async ({
  request,
}) => {
  const url = api + "/ops/prometheus";
  for (const [password, expected] of [
    [process.env.DEMO_PASSWORD!, 401],
    [process.env.OPERATOR_PASSWORD!, 200],
  ] as const) {
    const res = await request.get(url, {
      headers: {
        Authorization:
          "Basic " + Buffer.from("operator:" + password).toString("base64"),
      },
    });
    expect(res.status()).toBe(expected);
    expect(res.headers()["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
  }
  const token = (await (await request.get(api + "/csrf")).json()).token;
  for (let i = 1; i <= 11; i++) {
    const r = await request.post((i % 2 ? api : replica) + "/session", {
      form: { username: "resident487", password: "wrong", _csrf: token },
    });
    expect(r.status()).toBe(i <= 10 ? 401 : 429);
    if (i === 11) {
      expect(r.headers()["retry-after"]).toBe("60");
      expect((await r.json()).status).toBe(429);
    }
  }
});

test("only operators may request outbox recovery", async ({ request }) => {
  const url = api + "/ops/outbox/" + crypto.randomUUID() + "/requeue";
  const resident = await login(request, "resident10");
  expect((await request.post(url, { headers: resident })).status()).toBe(403);
  const operator = await login(request, "operator");
  const conflict = await request.post(url, { headers: operator });
  expect(conflict.status()).toBe(409);
  expect((await conflict.json()).status).toBe(409);
});

test("API errors carry status and the request correlation ID", async ({
  request,
}) => {
  const check = async (
    r: import("@playwright/test").APIResponse,
    status: number,
  ) => {
    expect(r.status()).toBe(status);
    expect(r.headers()["content-type"]).toContain("application/problem+json");
    expect(await r.json()).toMatchObject({
      status,
      requestId: r.headers()["x-request-id"],
    });
  };
  await check(await request.get(api + "/me"), 401);
  const headers = await login(request, "staff1");
  await check(await request.get(api + "/drives?size=0"), 400);
  await check(await request.get(api + "/me/inbox"), 403);
  await check(
    await request.get(api + "/drives/" + crypto.randomUUID() + "/summary"),
    404,
  );
  const t = new Date().toISOString();
  await check(
    await request.post(api + "/drives", {
      headers,
      data: { capacity: 1, opens: t, cutoff: t, start: t },
    }),
    422,
  );
});
