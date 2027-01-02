import bcrypt from "bcrypt";
import { z } from "zod";
import { db, transaction, Problem, type Client } from "./db.js";
import { limit } from "./sql.js";

const credentials = z.strictObject({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_-]{3,31}$/),
  password: z
    .string()
    .min(12)
    .max(72)
    .refine((v) => Buffer.byteLength(v) <= 72 && v.trim().length >= 12),
});
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{2,19}$/);
const text = z.string().trim().min(1).max(100);
const details = z.strictObject({
  name: text,
  district: text,
  location: text,
  region: text,
  address: z.string().trim().min(1).max(160),
  pin: z.string().regex(/^[1-9][0-9]{5}$/),
  kind: z.enum(["Public", "Private", "University", "Community", "Other"]),
});
const status = z.strictObject({ active: z.boolean() });
const assignment = z.strictObject({ code });
async function audit(
  c: Client,
  actor: string,
  action: string,
  subject: string,
) {
  await c.query(
    "INSERT INTO admin_history(actor_id,action,subject) VALUES ($1,$2,$3)",
    [actor, action, subject],
  );
}
async function clinicId(c: Client, code: string) {
  const {
    rows: [clinic],
  } = await c.query("SELECT id FROM clinics WHERE code=$1 AND active", [code]);
  if (!clinic) throw new Problem(422);
  return clinic.id;
}

// The route supplies identity and role. Never accept them in the registration body.
export async function register(data: unknown, peer: string) {
  const { username, password } = credentials.parse(data);
  if (!(await db.query(limit, ["signup:" + peer, 10])).rowCount)
    throw new Problem(429);
  const hash = await bcrypt.hash(password, 12);
  return (
    await db.query("SELECT create_member(NULL,$1,$2,NULL) id", [username, hash])
  ).rows[0];
}
export async function addStaff(actor: string, data: unknown) {
  const input = credentials.extend({ code }).parse(data);
  const hash = await bcrypt.hash(input.password, 12);
  return transaction(async (c) => {
    const clinic = await clinicId(c, input.code);
    const {
      rows: [result],
    } = await c.query("SELECT create_member($1,$2,$3,$4) id", [
      actor,
      input.username,
      hash,
      clinic,
    ]);
    if (!result.id) throw new Problem(409);
    await audit(c, actor, "Created staff", input.username + " · " + input.code);
    return result;
  });
}
export async function changeAccount(actor: string, id: string, data: unknown) {
  const input = z.union([status, assignment]).parse(data);
  return transaction(async (c) => {
    const enabled = "active" in input ? input.active : null;
    const clinic = "code" in input ? await clinicId(c, input.code) : null;
    const {
      rows: [row],
    } = await c.query("SELECT revise_member($1,$2,$3,$4) login", [
      actor,
      id,
      enabled,
      clinic,
    ]);
    if (!row.login) throw new Problem(409);
    if ("code" in input)
      await audit(c, actor, "Assigned staff", row.login + " · " + input.code);
    else
      await audit(
        c,
        actor,
        enabled ? "Enabled account" : "Disabled account",
        row.login,
      );
  });
}
export async function saveHospital(
  actor: string,
  id: string | null,
  data: unknown,
) {
  const input = id ? details.parse(data) : details.extend({ code }).parse(data);
  const fields = [
    input.name,
    input.district,
    input.location,
    input.region,
    input.address,
    input.pin,
    input.kind,
  ];
  return transaction(async (c) => {
    const {
      rows: [hospital],
    } =
      "code" in input
        ? await c.query(
            "INSERT INTO clinics(name,district,location,region,address,pin,kind,code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,code",
            [...fields, input.code],
          )
        : await c.query(
            "UPDATE clinics SET name=$1,district=$2,location=$3,region=$4,address=$5,pin=$6,kind=$7 WHERE id=$8 RETURNING id,code",
            [...fields, id],
          );
    if (!hospital) throw new Problem(404);
    await audit(
      c,
      actor,
      id ? "Edited hospital" : "Added hospital",
      hospital.code + " · " + input.name,
    );
    return hospital;
  });
}
export async function setHospitalStatus(
  actor: string,
  id: string,
  data: unknown,
) {
  const { active } = status.parse(data);
  return transaction(async (c) => {
    // Publication takes a shared clinic lock. Check commitments in a fresh
    // statement after waiting, so a concurrent publication cannot be hidden.
    const {
      rows: [clinic],
    } = await c.query(
      "SELECT code,active FROM clinics WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!clinic) throw new Problem(404);
    if (active === clinic.active) throw new Problem(409);
    if (
      !active &&
      (
        await c.query(
          "SELECT 1 FROM vaccination_drives WHERE clinic_id=$1 AND published_at IS NOT NULL AND starts_at>clock_timestamp() LIMIT 1",
          [id],
        )
      ).rowCount
    )
      throw new Problem(409);
    await c.query("UPDATE clinics SET active=$1 WHERE id=$2", [active, id]);
    await audit(
      c,
      actor,
      active ? "Activated hospital" : "Deactivated hospital",
      clinic.code,
    );
  });
}

const pages = {
  hospitals: `SELECT id,code,name,active,region,location,district,pin,address,kind,
    (SELECT count(*)::int FROM accounts a WHERE a.clinic_id=c.id AND a.active) staff
    FROM clinics c WHERE code>$1 AND concat_ws(' ',name,code,district,location,pin) ILIKE $2
    ORDER BY code LIMIT 21`,
  accounts: `SELECT a.id,a.login,a.role,a.active,c.code,c.name FROM accounts a
    LEFT JOIN clinics c ON a.clinic_id=c.id WHERE a.role IN ('STAFF','RESIDENT')
    AND a.login>$1 AND concat_ws(' ',a.login,a.role,c.code) ILIKE $2 ORDER BY a.login LIMIT 21`,
  history: `SELECT h.id,a.login,h.action,h.subject,h.changed_at FROM admin_history h
    JOIN accounts a ON a.id=h.actor_id WHERE h.id < $1::bigint
    AND concat_ws(' ',h.subject,h.action,a.login) ILIKE $2 ORDER BY h.id DESC LIMIT 21`,
};
export async function page(name: keyof typeof pages, query: unknown) {
  const { q, cursor } = z
    .object({
      q: z.string().max(100).default(""),
      cursor: z.string().max(64).optional(),
    })
    .parse(query);
  const after =
    name === "history"
      ? z
          .string()
          .regex(/^\d{1,19}$/)
          .refine((x) => BigInt(x) <= 9223372036854775807n)
          .parse(cursor ?? "9223372036854775807")
      : (cursor ?? "");
  const { rows } = await db.query(pages[name], [after, "%" + q + "%"]);
  const items = rows.slice(0, 20);
  const field = { hospitals: "code", accounts: "login", history: "id" }[name];
  return { items, next: rows.length > 20 ? items[19][field] : null };
}
export async function overview() {
  return (
    await db.query(`SELECT
    (SELECT count(*)::int FROM clinics WHERE active) hospitals,
    (SELECT count(*)::int FROM accounts WHERE role='STAFF' AND active) staff,
    (SELECT count(*)::int FROM accounts WHERE role='RESIDENT' AND active) residents,
    count(*) FILTER (WHERE state='CONFIRMED')::int confirmed,
    count(*) FILTER (WHERE state='WAITING')::int waiting,
    count(*) FILTER (WHERE state='OFFERED')::int offered FROM appointment_entries`)
  ).rows[0];
}
