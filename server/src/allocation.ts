import { setTimeout as sleep } from "node:timers/promises";
import { Histogram, Counter } from "@prometheus-io/client";
import {
  transaction,
  Problem,
  writers,
  seconds,
  code,
  type Client,
} from "./db.js";
import * as sql from "./sql.js";

export type Account = {
  id: string;
  login: string;
  role: string;
  clinic: string | null;
};
const duration = new Histogram({
  name: "doserelay_booking_seconds",
  help: "Booking including admission and retries",
});
const bookings = new Counter({
  name: "doserelay_bookings_total",
  help: "Booking requests including replay",
  labelNames: ["result"],
});

function actor(c: Client, id: string) {
  return c.query("SELECT set_config('app.actor',$1,true)", [id]);
}

// Lock first, then use fresh READ COMMITTED snapshots for every decision.
export async function reconcile(c: Client, drive: string) {
  const {
    rows: [driveRow],
  } = await c.query("SELECT lock_published_drive($1) AS capacity", [drive]);
  if (!driveRow) throw new Problem(404);
  await c.query(sql.expire, [drive]);
  const occupied = Number((await c.query(sql.occupied, [drive])).rows[0].count);
  const free = driveRow.capacity - occupied;
  if (free <= 0) return 0;
  const promoted = await c.query(sql.promote, [seconds, drive, drive, free]);
  return free - (promoted.rowCount ?? 0);
}

async function allocate(
  c: Client,
  resident: string,
  drive: string,
  key: string,
) {
  if (!(await c.query(sql.claim, [resident, key, drive])).rowCount) {
    const {
      rows: [prior],
    } = await c.query(
      "SELECT drive_id,entry_id,outcome FROM idempotency_requests WHERE resident_id=$1 AND request_key=$2",
      [resident, key],
    );
    if (prior?.drive_id !== drive) throw new Problem(409);
    return { id: prior.entry_id, state: prior.outcome };
  }
  const state = (await reconcile(c, drive)) > 0 ? "CONFIRMED" : "WAITING";
  await actor(c, resident);
  const {
    rows: [entry],
  } = await c.query(sql.allocate, [resident, state, drive]);
  if (!entry) throw new Problem(422);
  await c.query(
    "UPDATE idempotency_requests SET entry_id=$1,outcome=$2 WHERE resident_id=$3 AND request_key=$4",
    [entry.id, state, resident, key],
  );
  return { id: entry.id, state };
}
export async function book(resident: string, drive: string, key: string) {
  const end = duration.startTimer();
  let result = "error";
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const entry = await transaction(
          (c) => allocate(c, resident, drive, key),
          writers,
        );
        result = entry.state;
        return entry;
      } catch (e) {
        if (
          attempt >= 3 ||
          !["55P03", "40P01", "40001"].includes(code(e) ?? "")
        )
          throw e;
        await sleep(40 + Math.random() * 100 * 2 ** attempt);
      }
    }
  } finally {
    bookings.inc({ result });
    end();
  }
}
const outcomes = {
  accept: "CONFIRMED",
  cancel: "CANCELLED",
  decline: "CANCELLED",
  "check-in": "CHECKED_IN",
};
export function change(
  user: Account,
  id: string,
  action: keyof typeof outcomes,
) {
  return transaction(async (c) => {
    const staff = action === "check-in";
    const {
      rows: [drive],
    } = await c.query(sql.scope, [id, staff, user.clinic, staff, user.id]);
    if (!drive) throw new Problem(404);
    await reconcile(c, drive.id);
    await actor(c, user.id);
    const state = outcomes[action];
    if (!(await c.query(sql.change, [state, id, action])).rowCount)
      throw new Problem(409);
    if (state === "CANCELLED") {
      await actor(c, "");
      await reconcile(c, drive.id);
    }
    return { id, state };
  });
}
