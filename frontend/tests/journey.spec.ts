import { test, expect, type APIRequestContext } from "@playwright/test";

const api = "http://127.0.0.1:18090/api/v1";
const replica = "http://127.0.0.1:18091/api/v1";
async function login(client: APIRequestContext, username: string) {
  const token = async () =>
    (await (await client.get(api + "/csrf")).json()).token;
  const res = await client.post(api + "/session", {
    form: {
      username,
      password: process.env.DEMO_PASSWORD!,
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
  expect((await request.get(api + "/ops/summary")).status()).toBe(200);
  expect((await request.get(api + "/ops/prometheus")).status()).toBe(200);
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
  await click("Appointments");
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
