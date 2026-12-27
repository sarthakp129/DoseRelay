import { db, log, transaction } from "./db.js";
import { reconcile } from "./allocation.js";
import * as sql from "./sql.js";

export async function deliver(id: string) {
  const inserted = await db.query(sql.deliver, [id]);
  if (
    !inserted.rowCount &&
    !(
      await db.query("SELECT 1 FROM notification_inbox WHERE event_id=$1", [id])
    ).rowCount
  )
    throw Error("Unknown event");
}
export async function publish(send = deliver) {
  for (let i = 0; i < 50; i++) {
    const lease = crypto.randomUUID();
    const {
      rows: [event],
    } = await db.query(sql.lease, [lease]);
    if (!event) return;
    try {
      await send(event.id);
      await db.query(
        "UPDATE outbox_events SET published_at=now(),lease_id=NULL WHERE id=$1 AND lease_id=$2",
        [event.id, lease],
      );
    } catch {
      log.warn("Delivery retry scheduled");
      await db.query(sql.retry, [event.id, lease]);
      return;
    }
  }
}
export async function sweep() {
  let healthy = true;
  for (const { drive_id } of (await db.query(sql.due)).rows) {
    try {
      await transaction((c) => reconcile(c, drive_id));
    } catch {
      healthy = false;
      log.error("Sweep failed");
    }
  }
  if (healthy && (await db.query(sql.heartbeat)).rowCount)
    log.info("DoseRelay sweep healthy");
}
