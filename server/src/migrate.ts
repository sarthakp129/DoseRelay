import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import bcrypt from "bcrypt";
import { z } from "zod";
import { transaction, log, close, role, code, type Client } from "./db.js";

async function migrate(c: Client) {
  await c.query("SELECT pg_advisory_xact_lock(72461)");
  const {
    rows: [state],
  } = await c.query(
    "SELECT to_regclass('flyway_schema_history') flyway,to_regclass('node_migrations') ledger,to_regclass('accounts') accounts",
  );
  if (!state.ledger && state.accounts && !state.flyway)
    throw Error("Unrecognized database");
  const adoption = state.flyway && !state.ledger;
  const history = adoption
    ? (
        await c.query(
          "SELECT script, checksum, success FROM flyway_schema_history WHERE version IS NOT NULL ORDER BY installed_rank",
        )
      ).rows
    : [];
  if (adoption && history.length !== 8) throw Error("Expected V1–V8");
  await c.query(
    "CREATE TABLE IF NOT EXISTS node_migrations(version int PRIMARY KEY, digest text NOT NULL)",
  );
  const prior = (
    await c.query("SELECT version,digest FROM node_migrations ORDER BY version")
  ).rows;
  const scripts = ["../backend/src/main/resources/db/migration", "sql"]
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((f) => /^V\d+__.*\.sql$/.test(f))
        .map((f) => ({ dir, f, version: Number(f.split("__")[0].slice(1)) })),
    )
    .sort((a, b) => a.version - b.version);
  if (scripts.length < 10 || prior.length > scripts.length)
    throw Error("Incomplete migration set");
  for (const [i, { dir, f, version }] of scripts.entries()) {
    const sql = readFileSync(dir + "/" + f, "utf8");
    const digest = createHash("sha256").update(sql).digest("hex");
    if (version !== i + 1) throw Error("Invalid migration order");
    if (prior[i]) {
      if (prior[i].version !== version || prior[i].digest !== digest)
        throw Error("Migration drift");
      continue;
    }
    if (history[i]) {
      const h = history[i];
      if (
        !h.success ||
        h.script !== f ||
        h.checksum !== (crc32(sql.replace(/[\r\n]/g, "")) | 0)
      )
        throw Error("Flyway drift");
    } else await c.query(sql);
    await c.query("INSERT INTO node_migrations VALUES ($1,$2)", [
      version,
      digest,
    ]);
  }
}

async function provision(c: Client) {
  const {
    API_DB_PASSWORD: api,
    WORKER_DB_PASSWORD: worker,
    DEMO_PASSWORD: resident,
    STAFF_PASSWORD: staff,
    OPERATOR_PASSWORD: operator,
    ADMIN_PASSWORD: admin,
    DB_PASSWORD: owner,
  } = process.env;
  const values = z
    .array(z.string().regex(/^[!-~]{16,64}$/))
    .parse([resident, staff, operator, admin]);
  if (new Set([api, worker, owner, ...values]).size !== 7)
    throw Error("Secrets must be distinct");
  // Bind credentials as parameters, keeping cleartext out of the SQL statement.
  await c.query(`CREATE FUNCTION pg_temp.configure_login(r text,p text) RETURNS void LANGUAGE plpgsql AS $$
 BEGIN EXECUTE format('ALTER ROLE %I PASSWORD %L',r,p); END $$`);
  await c.query("SET LOCAL password_encryption='scram-sha-256'");
  for (const [name, password] of [
    ["api", api],
    ["worker", worker],
  ])
    await c.query("SELECT pg_temp.configure_login($1,$2)", [
      "doserelay_" + name,
      z.string().min(24).parse(password),
    ]);
  const existing = (await c.query("SELECT 1 FROM accounts LIMIT 1")).rowCount;
  const rotate = process.env.ROTATE_DEMO_CREDENTIALS === "true";
  // Bootstrap on both fresh clusters and upgrades. Never promote an existing login.
  if (!(await c.query("SELECT 1 FROM accounts WHERE role='ADMIN'")).rowCount) {
    await c.query(
      "INSERT INTO accounts(login,password_hash,role,seeded) VALUES ('admin',$1,'ADMIN',true)",
      [await bcrypt.hash(values[3], 12)],
    );
  }
  if (existing && !rotate) {
    if (
      (
        await c.query(
          "SELECT 1 FROM accounts GROUP BY password_hash HAVING count(distinct role)>1",
        )
      ).rowCount
    )
      throw Error("Shared credentials");
    return;
  }
  const hashes = await Promise.all(values.map((v) => bcrypt.hash(v, 12)));
  if (existing) {
    await c.query(
      "UPDATE accounts SET password_hash=CASE role WHEN 'RESIDENT' THEN $1 WHEN 'STAFF' THEN $2 WHEN 'OPERATOR' THEN $3 WHEN 'ADMIN' THEN $4 END WHERE seeded",
      hashes,
    );
    await c.query("DELETE FROM node_session; DELETE FROM spring_session");
    return;
  }
  for (const [i, clinic] of [
    ["Willow Health Centre", "Kapurthala", "Phagwara"],
    ["Lakeview Clinic", "Jalandhar", "Model Town"],
  ].entries()) {
    const {
      rows: [{ id }],
    } = await c.query(
      "INSERT INTO clinics(name,district,location) VALUES ($1,$2,$3) RETURNING id",
      clinic,
    );
    await c.query(
      "INSERT INTO accounts(login,password_hash,role,clinic_id,seeded) VALUES ($1,$2,'STAFF',$3,true)",
      ["staff" + (i + 1), hashes[1], id],
    );
    await c.query(
      "INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at) VALUES ($1,$2,now()-interval '1 day',now()+interval '6 days',now()+interval '7 days',now())",
      [id, i ? 100 : 1],
    );
  }
  await c.query(
    "INSERT INTO accounts(login,password_hash,role,seeded) SELECT 'resident'||i,$1,'RESIDENT',true FROM generate_series(1,500) i",
    [hashes[0]],
  );
  await c.query(
    "INSERT INTO accounts(login,password_hash,role,seeded) VALUES ('operator',$1,'OPERATOR',true)",
    [hashes[2]],
  );
}
if (role !== "migrate") throw Error("Expected migration role");
try {
  await transaction(async (c) => {
    await migrate(c);
    await provision(c);
  });
  log.info("Schema ready");
} catch (e) {
  log.error(
    {
      code: code(e),
      reason:
        e instanceof Error && e.constructor === Error ? e.message : undefined,
    },
    "Migration rejected",
  );
  process.exitCode = 1;
} finally {
  await close();
}
