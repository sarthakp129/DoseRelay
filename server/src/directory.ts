import { transaction, Problem, db } from "./db.js";
import * as sql from "./sql.js";
import type { Account } from "./allocation.js";
import { z } from "zod";
export const uuid = z.guid().toLowerCase();
const search = z.object({
  q: z.string().max(256).default(""),
  date: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.iso.date().optional(),
  ),
  clinicId: uuid.optional(),
  cursor: uuid.optional(),
  size: z.coerce.number().int().min(1).max(100).default(100),
});
export async function list(
  name: "clinics" | "drives" | "inbox",
  user: Account,
  query: unknown,
) {
  const { q, date, cursor, size, clinicId } = search.parse(query);
  const { id, role, clinic } = user;
  const params = {
    clinics: [q, cursor, cursor],
    drives: [
      role,
      clinic,
      role,
      q,
      date,
      date,
      cursor,
      cursor,
      role,
      clinic,
      role,
      clinicId,
    ],
    inbox: [id, cursor, cursor, id],
  };
  const { rows } = await db.query(sql[name], [...params[name], size + 1]);
  const items = rows.slice(0, size);
  if (name === "drives")
    for (const row of items) row.remaining = Number(row.remaining);
  return { items, next: rows.length > size ? items.at(-1).id : null };
}
const time = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
export async function create(user: Account, data: unknown) {
  const { capacity, opens, cutoff, start } = z
    .object({
      capacity: z.number().int().min(1).max(10000),
      opens: time,
      cutoff: time,
      start: time,
    })
    .parse(data);
  if (opens >= cutoff || cutoff > start) throw new Problem(422);
  const {
    rows: [drive],
  } = await db.query(sql.create, [
    user.clinic,
    capacity,
    opens,
    cutoff,
    start,
    user.id,
  ]);
  if (!drive) throw new Problem(409);
  return drive;
}
export async function summary(user: Account, drive: string, query: unknown) {
  const { size, cursor, ref } = z
    .object({
      size: z.coerce.number().int().min(1).max(500).default(100),
      cursor: z
        .string()
        .regex(/^[1-9]\d{0,18}$/)
        .refine((x) => BigInt(x) <= 9223372036854775807n)
        .default("9223372036854775807"),
      ref: z
        .string()
        .regex(/^[a-fA-F0-9-]{0,36}$/)
        .default(""),
    })
    .parse(query);
  return transaction(
    async (c) => {
      if (
        !(
          await c.query(
            "SELECT 1 FROM vaccination_drives WHERE id=$1 AND clinic_id=$2",
            [drive, user.clinic],
          )
        ).rowCount
      )
        throw new Problem(404);
      const counts: Record<string, number> = {
        WAITING: 0,
        CONFIRMED: 0,
        OFFERED: 0,
        CHECKED_IN: 0,
        CANCELLED: 0,
        EXPIRED: 0,
      };
      for (const row of (
        await c.query(
          "SELECT state,count(*) FROM appointment_entries WHERE drive_id=$1 GROUP BY state",
          [drive],
        )
      ).rows)
        counts[row.state] = Number(row.count);
      const { rows } = await c.query(sql.page, [
        user.clinic,
        drive,
        cursor,
        "%" + ref.toLowerCase() + "%",
        size + 1,
      ]);
      const nextCursor =
        rows.length > size ? String(rows[size - 1].queue_no) : null;
      const items = rows.slice(0, size);
      for (const row of items) {
        delete row.queue_no;
        if (row.position !== null) row.position = Number(row.position);
      }
      return {
        items,
        total: Object.values(counts).reduce((a, b) => a + b, 0),
        counts,
        nextCursor,
      };
    },
    db,
    true,
  );
}
export async function metrics() {
  const {
    rows: [data],
  } = await db.query(sql.metrics);
  return Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, Number(v)]),
  );
}
