import pg from "pg";
import { readFileSync } from "node:fs";
import { z } from "zod";
import pino from "pino";
import { Histogram } from "@prometheus-io/client";
export const log = pino({ base: { service: process.env.APP_ROLE ?? "api" } });
export class Problem extends Error {
  constructor(readonly status: number) {
    super("Request failed");
  }
}
export class WriterQueueTimeout extends Problem {
  constructor() {
    super(503);
  }
}
export const code = (error: unknown) => (error as { code?: string })?.code;
export const role = z
  .enum(["api", "worker", "migrate"])
  .default("api")
  .parse(process.env.APP_ROLE);
export const seconds = z.coerce
  .number()
  .int()
  .min(1)
  .max(86400)
  .default(300)
  .parse(process.env.OFFER_SECONDS);
const wait = new Histogram({
  name: "doserelay_pool_wait_seconds",
  help: "Transaction connection checkout",
  labelNames: ["pool"],
});
export const config = {
  host: process.env.PGHOST ?? "127.0.0.1",
  port: Number(process.env.PGPORT ?? 5433),
  database: "doserelay",
  user: role === "migrate" ? "doserelay" : "doserelay_" + role,
  password: z.string().min(16).parse(process.env.DB_PASSWORD),
  ssl: process.env.RDS_CA
    ? { ca: readFileSync(process.env.RDS_CA, "utf8"), rejectUnauthorized: true }
    : false,
  connectionTimeoutMillis: 3000,
  statement_timeout: role === "migrate" ? 60000 : 10000,
  idle_in_transaction_session_timeout: 15000,
  application_name: "doserelay-" + role,
};
function pool(max: number) {
  const p = new pg.Pool({ ...config, max });
  p.on("error", (e) => log.warn({ code: code(e) }, "Idle connection lost"));
  return p;
}
export const db = pool(5);
// Separate queue for hot writers so waiting for one drive does not consume session connections.
export const writers = role === "api" ? pool(3) : db;
export type Client = pg.PoolClient;
export async function transaction<T>(
  fn: (c: Client) => Promise<T>,
  p = db,
  read = false,
) {
  const done = wait.startTimer({ pool: p === db ? "general" : "booking" });
  let broken = false;
  const c = await p
    .connect()
    .catch((e: unknown) => {
      // pg-pool v3 emits this uncoded error for a queued checkout. No SQL has run.
      if (
        p === writers &&
        role === "api" &&
        e instanceof Error &&
        e.message === "timeout exceeded when trying to connect"
      )
        throw new WriterQueueTimeout();
      throw e;
    })
    .finally(() => done());
  try {
    const start = read
      ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
      : "BEGIN ISOLATION LEVEL READ COMMITTED";
    await c.query(start + "; SET LOCAL lock_timeout='3s'");
    const value = await fn(c);
    await c.query("COMMIT");
    return value;
  } catch (e) {
    try {
      await c.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw e;
  } finally {
    c.release(broken);
  }
}
export async function close() {
  await Promise.all([...new Set([db, writers])].map((p) => p.end()));
}
