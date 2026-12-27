import {
  collectDefaultMetrics,
  register,
  Histogram,
  Gauge,
} from "@prometheus-io/client";
import { db, writers, log } from "./db.js";
import { metrics } from "./directory.js";
import { sample } from "./sql.js";
import type { RequestHandler } from "express";
collectDefaultMetrics();
const http = new Histogram({
  name: "http_server_requests_seconds",
  help: "HTTP duration",
  labelNames: ["uri", "method", "status"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
});
export const observe: RequestHandler = (req, res, next) => {
  const done = http.startTimer();
  res.on("finish", () => {
    const labels = {
      uri: typeof req.route?.path === "string" ? req.route.path : "other",
      method: req.method,
      status: String(res.statusCode),
    };
    const seconds = done(labels);
    log.info(
      { ...labels, requestId: res.get("X-Request-ID"), seconds },
      "Request",
    );
  });
  next();
};
const gauges = new Map<string, Gauge>();
function set(name: string, value: number) {
  if (!gauges.has(name))
    gauges.set(name, new Gauge({ name: "doserelay_" + name, help: name }));
  gauges.get(name)!.set(value);
}
export async function scrape() {
  const data = { ...(await metrics()), ...(await db.query(sample)).rows[0] };
  for (const [k, v] of Object.entries(data)) set(k, Number(v));
  const pools = [db, writers];
  set(
    "pool_active",
    pools.reduce((sum, p) => sum + p.totalCount - p.idleCount, 0),
  );
  set(
    "pool_pending",
    pools.reduce((sum, p) => sum + p.waitingCount, 0),
  );
  return register.metrics();
}
