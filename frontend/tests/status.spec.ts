import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";

test("readiness and page recover without restarting Java", async ({
  page,
  request,
}) => {
  const project = process.env.COMPOSE_PROJECT_NAME ?? "";
  if (!/^drtest[a-f0-9]{12}$/.test(project)) throw Error("Use scripts/e2e.sh");
  const db = (...args: string[]) =>
    execFileSync("docker", ["compose", "-p", project, ...args, "db"], {
      cwd: "..",
    });
  const status = page.getByRole("heading", { name: "Service available" });
  await page.goto("/");
  await expect(status).toBeVisible();
  const retry = page.getByRole("button", { name: "Check again" });
  try {
    db("stop");
    expect((await request.get("/api/v1/ops/health/liveness")).status()).toBe(
      200,
    );
    expect((await request.get("/api/v1/ops/health/readiness")).status()).toBe(
      503,
    );
    await retry.click();
    await expect(page.getByText("Service unavailable")).toBeVisible({
      timeout: 10000,
    });
  } finally {
    db("up", "-d", "--wait");
  }
  await retry.click();
  await expect(status).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
