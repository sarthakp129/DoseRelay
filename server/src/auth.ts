import session from "express-session";
import postgres from "connect-pg-simple";
import { csrfSync } from "csrf-sync";
import type { Express, RequestHandler } from "express";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";
import bcrypt from "bcrypt";
import { z } from "zod";
import { db, Problem, log } from "./db.js";
import { register } from "./administration.js";
import { limit } from "./sql.js";
import type { Account } from "./allocation.js";

declare module "express-session" {
  interface SessionData {
    account?: string;
    revision?: number;
  }
}
declare module "express-serve-static-core" {
  interface Request {
    account: Account;
  }
}
export const prisma = new PrismaClient({ adapter: new PrismaPg(db) });
const credentials = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(72),
});
const dummy = bcrypt.hash(crypto.randomUUID(), 12);

async function authenticate(
  username: string,
  password: string,
  peer: string,
  basic = false,
) {
  for (const [bucket, max] of [
    ["peer:" + peer, 600],
    [basic ? "scrape:" + peer : "login:" + username, basic ? 120 : 10],
  ]) {
    if (!(await db.query(limit, [bucket, max])).rowCount)
      throw new Problem(429);
  }
  const user = await prisma.account.findUnique({ where: { login: username } });
  const valid = await bcrypt.compare(
    password,
    user?.password_hash ?? (await dummy),
  );
  if (!user?.active || !valid) throw new Problem(401);
  return { id: user.id, revision: user.revision };
}

export function secure(app: Express) {
  const secure = process.env.SECURE_COOKIES === "true";
  if (secure) app.set("trust proxy", 1);
  const Store = postgres(session);
  const store = new Store({
    pool: db,
    tableName: "node_session",
    errorLog: () => log.warn("Session cleanup failed"),
  });
  app.use(
    session({
      store,
      secret: z.string().min(32).parse(process.env.SESSION_SECRET),
      name: "SESSION",
      saveUninitialized: false,
      resave: false,
      rolling: true,
      cookie: { httpOnly: true, sameSite: "lax", secure, maxAge: 1800000 },
    }),
  );
  const csrf = csrfSync({
    getTokenFromRequest: (r) => r.get("X-CSRF-TOKEN") ?? r.body?._csrf,
  });
  const root = "/api/v1";
  app.get(root + "/csrf", (req, res) =>
    res.json({ token: csrf.generateToken(req) }),
  );
  app.use(csrf.csrfSynchronisedProtection);
  app.post(root + "/residents", async (req, res) => {
    if (req.session.account) throw new Problem(403);
    res
      .status(201)
      .json(await register(req.body, req.socket.remoteAddress ?? "unknown"));
  });
  app.post(root + "/session", async (req, res) => {
    const { username, password } = credentials.parse(req.body);
    const { id, revision } = await authenticate(
      username,
      password,
      req.socket.remoteAddress ?? "unknown",
    );
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate((e) => (e ? reject(e) : resolve())),
    );
    req.session.account = id;
    req.session.revision = revision;
    await new Promise<void>((resolve, reject) =>
      req.session.save((e) => (e ? reject(e) : resolve())),
    );
    res.sendStatus(204);
  });
  app.delete(root + "/session", (req, res, next) =>
    req.session.destroy((e) =>
      e ? next(e) : res.clearCookie("SESSION").sendStatus(204),
    ),
  );
  app.use(async (req, _res, next) => {
    let id = req.session.account;
    let revision = req.session.revision;
    const basic = req.get("authorization");
    if (req.path === root + "/ops/prometheus" && basic?.startsWith("Basic ")) {
      const [user, ...rest] = Buffer.from(basic.slice(6), "base64")
        .toString()
        .split(":");
      if (user !== "operator") throw new Problem(401);
      const scrape = await authenticate(
        user,
        rest.join(":"),
        req.socket.remoteAddress ?? "unknown",
        true,
      );
      id = scrape.id;
      revision = scrape.revision;
    }
    if (!id) throw new Problem(401);
    if (revision === undefined) {
      delete req.session.account;
      throw new Problem(401);
    }
    const account = await prisma.account.findUnique({
      where: { id, active: true, revision },
      select: { id: true, login: true, role: true, clinic: true },
    });
    if (!account) {
      delete req.session.account;
      delete req.session.revision;
      throw new Problem(401);
    }
    req.account = account;
    next();
  });
  return store;
}
export const allow =
  (...roles: string[]): RequestHandler =>
  (req, _res, next) =>
    next(roles.includes(req.account.role) ? undefined : new Problem(403));
