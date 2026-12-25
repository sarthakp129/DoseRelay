import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
test("login and resident portal pass automated accessibility checks", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Service available")).toBeVisible();
  const check = async () => {
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(
      result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  };
  await check();
  await page.getByLabel("Demo account").fill("resident42");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("tab", { name: "Find a drive" })).toBeVisible();
  await check();
});
