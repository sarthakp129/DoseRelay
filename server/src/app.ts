import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { STATUS_CODES } from "node:http";
import { z } from "zod";
import swagger from "swagger-ui-express";
import { db, Problem, log, code } from "./db.js";
import { secure, allow } from "./auth.js";
import { book, change } from "./allocation.js";
import * as sql from "./sql.js";
import * as admin from "./administration.js";
import * as directory from "./directory.js";
import { uuid } from "./directory.js";
import { observe, scrape } from "./metrics.js";
import { spec } from "./spec.js";

export const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    strictTransportSecurity:
      process.env.SECURE_COOKIES === "true" ? undefined : false,
  }),
);
app.use((req, res, next) => {
  const id = req.get("X-Request-ID") ?? "";
  res.set(
    "X-Request-ID",
    /^[a-zA-Z0-9._-]{1,64}$/.test(id) ? id : crypto.randomUUID(),
  );
  res.set("Cache-Control", "no-store");
  next();
}, observe);
const root = "/api/v1";
const health = root + "/ops/health";
app.get(health + "/liveness", (_, res) => res.json({ status: "UP" }));
app.get([health, health + "/readiness"], async (_, res) => {
  try {
    await db.query("SELECT id FROM vaccination_drives LIMIT 0");
    res.json({ status: "UP" });
  } catch {
    res.status(503).json({ status: "DOWN" });
  }
});
app.use(
  express.static("public"),
  express.json({ limit: "16kb" }),
  express.urlencoded({ extended: false, limit: "4kb" }),
);
export const store = secure(app);
const staff = allow("STAFF"),
  resident = allow("RESIDENT"),
  operator = allow("OPERATOR");
const manage = express.Router();
manage.use(allow("ADMIN"));
manage.get("/summary", async (_req, res) => res.json(await admin.overview()));
for (const name of ["hospitals", "accounts", "history"] as const)
  manage.get("/" + name, async (req, res) =>
    res.json(await admin.page(name, req.query)),
  );
manage.post("/hospitals", async (req, res) =>
  res
    .status(201)
    .json(await admin.saveHospital(req.account.id, null, req.body)),
);
manage.put("/hospitals/:id", async (req, res) =>
  res.json(
    await admin.saveHospital(
      req.account.id,
      uuid.parse(req.params.id),
      req.body,
    ),
  ),
);
manage.patch("/hospitals/:id/status", async (req, res) => {
  await admin.setHospitalStatus(
    req.account.id,
    uuid.parse(req.params.id),
    req.body,
  );
  res.sendStatus(204);
});
manage.post("/staff", async (req, res) =>
  res.status(201).json(await admin.addStaff(req.account.id, req.body)),
);
manage.patch("/accounts/:id", async (req, res) => {
  await admin.changeAccount(
    req.account.id,
    uuid.parse(req.params.id),
    req.body,
  );
  res.sendStatus(204);
});
app.use(root + "/admin", manage);
app.get(root + "/me", (req, res) => res.json(req.account));
for (const name of ["clinics", "drives", "inbox"] as const) {
  app.get(
    root + (name === "inbox" ? "/me/inbox" : "/" + name),
    name === "inbox" ? resident : allow("RESIDENT", "STAFF"),
    async (req, res) => {
      const page = await directory.list(name, req.account, req.query);
      if (page.next) res.set("X-Next-Cursor", page.next);
      res.json(page.items);
    },
  );
}
app.post(root + "/drives", staff, async (req, res) =>
  res.status(201).json(await directory.create(req.account, req.body)),
);
app.post(root + "/drives/:id/publish", staff, async (req, res) => {
  if (
    !(
      await db.query(sql.publish, [
        uuid.parse(req.params.id),
        req.account.clinic,
        req.account.id,
      ])
    ).rowCount
  )
    throw new Problem(409);
  res.sendStatus(204);
});
app.get(root + "/drives/:id/summary", staff, async (req, res) =>
  res.json(
    await directory.summary(req.account, uuid.parse(req.params.id), req.query),
  ),
);
app.post(root + "/entries", resident, async (req, res) =>
  res
    .status(201)
    .json(
      await book(
        req.account.id,
        uuid.parse(req.body?.driveId),
        uuid.parse(req.get("Idempotency-Key")),
      ),
    ),
);
app.post(root + "/entries/:id/:action", resident, async (req, res) =>
  res.json(
    await change(
      req.account,
      uuid.parse(req.params.id),
      z.enum(["accept", "decline", "cancel"]).parse(req.params.action),
    ),
  ),
);
app.post(root + "/check-ins", staff, async (req, res) =>
  res.json(
    await change(req.account, uuid.parse(req.body?.entryId), "check-in"),
  ),
);
app.get(root + "/me/entries", resident, async (req, res) => {
  const { rows } = await db.query(sql.entries, [req.account.id]);
  for (const r of rows)
    if (r.position !== null) r.position = Number(r.position);
  res.json(rows);
});
app.post(root + "/ops/outbox/:id/requeue", operator, async (req, res) => {
  if (
    !(
      await db.query("SELECT requeue_failed_event($1,$2) ok", [
        uuid.parse(req.params.id),
        req.account.id,
      ])
    ).rows[0].ok
  )
    throw new Problem(409);
  res.sendStatus(204);
});
app.get(root + "/ops/summary", operator, async (_, res) =>
  res.json(await directory.metrics()),
);
app.get(root + "/ops/prometheus", operator, async (_, res) =>
  res.type("text/plain").send(await scrape()),
);
app.get("/v3/api-docs", operator, (_, res) => res.json(spec));
app.use("/docs", operator, swagger.serve, swagger.setup(spec));
app.use(() => {
  throw new Problem(404);
});
function errorStatus(e: unknown) {
  if (e instanceof Problem) return e.status;
  if (e instanceof z.ZodError) return 400;
  if (
    typeof e === "object" &&
    e &&
    "status" in e &&
    typeof e.status === "number" &&
    [400, 403, 413, 415].includes(e.status)
  )
    return e.status;
  const sqlState = code(e) ?? "";
  if (sqlState === "23505") return 409;
  if (sqlState === "23514") return 422;
  if (
    sqlState.startsWith("08") ||
    ["55P03", "40P01", "40001", "57014", "57P01", "P1001", "P2024"].includes(
      sqlState,
    )
  )
    return 503;
  if (e instanceof Error && /timeout|connection|connect/i.test(e.message))
    return 503;
  return 500;
}
const errors: ErrorRequestHandler = (e, _req, res, next) => {
  if (res.headersSent) return next(e);
  const c = code(e);
  const status = errorStatus(e);
  const requestId = res.get("X-Request-ID");
  if (status >= 500) log.error({ requestId, code: c }, "Request failed");
  if (status === 429) res.set("Retry-After", "60");
  res.status(status).type("application/problem+json").json({
    type: "about:blank",
    title: STATUS_CODES[status],
    status,
    requestId,
  });
};
app.use(errors);
