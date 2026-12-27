import { app, store } from "./app.js";
import { db, log, close, role } from "./db.js";
import { prisma } from "./auth.js";
if (role !== "api") throw Error("Expected API role");
await db.query("SELECT id FROM vaccination_drives LIMIT 0");
const server = app.listen(
  Number(process.env.PORT ?? 8090),
  process.env.SERVER_ADDRESS ?? "127.0.0.1",
  () => log.info("API ready"),
);
const timer = setInterval(
  () =>
    db
      .query(
        "DELETE FROM login_limits WHERE started_at<now()-interval '10 minutes'",
      )
      .catch(() => log.warn("Rate limit cleanup failed")),
  600000,
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    clearInterval(timer);
    server.close(async () => {
      await store.close();
      await prisma.$disconnect();
      await close();
    });
  });
