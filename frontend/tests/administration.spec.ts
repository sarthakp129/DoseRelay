import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";

// The archived Spring reference runs the original journeys against V1–V8.
test("Node portal connects admin onboarding to staff publication and resident booking", async ({
  page,
}) => {
  test.skip(
    process.env.APP_ROLE !== "api",
    "Requires the Express V10 administration routes",
  );
  const username = "orchid_staff";
  const staffPassword = randomUUID(),
    residentPassword = randomUUID();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const click = (name: string) => button(name).click();
  const fill = (name: string, value: string) =>
    page.getByLabel(name).fill(value);
  async function login(user: string, password: string) {
    await fill("Demo account", user);
    await fill("Password", password);
    await click("Sign in");
  }
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await login("admin", process.env.ADMIN_PASSWORD!);
  await click("Add hospital");
  await fill("Hospital code", "ORCHID-1");
  await fill("Hospital name", "Orchid Demo");
  await page.getByLabel("Hospital type").selectOption("University");
  await fill("State", "Punjab");
  await fill("District", "Demo District");
  await fill("City or locality", "Demo Town");
  await fill("Street address", "Campus Road");
  await fill("PIN code", "144411");
  await click("Save hospital");
  const hospital = page.getByRole("article").filter({ hasText: "Orchid Demo" });
  await expect(hospital).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 375);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await hospital.getByRole("button", { name: "Add staff" }).click();
  await expect(page.getByLabel("Hospital code")).toHaveValue("ORCHID-1");
  await fill("Demo username", username);
  await fill("New password", staffPassword);
  await click("Create staff");
  await expect(hospital).toContainText("1 active staff");
  await page.getByRole("tab", { name: "Accounts" }).click();
  await fill("Search Accounts", username);
  await click("Search");
  await expect(page.getByRole("article")).toHaveCount(1);
  await click("Disable");
  await expect(button("Enable")).toBeVisible();
  await click("Enable");
  await expect(button("Disable")).toBeVisible();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByText("Created staff")).toBeVisible();
  await click("Sign out");
  await login(username, staffPassword);
  await page.getByRole("tab", { name: "Create drive" }).click();
  const ist = (hours: number) =>
    new Date(Date.now() + (hours + 5.5) * 3600000).toISOString().slice(0, 16);
  await fill("Capacity", "3");
  await fill("Booking opens", ist(-1));
  await fill("Booking closes", ist(1));
  await fill("Drive starts", ist(2));
  await click("Save draft");
  await click("Publish");
  await expect(button("Manage")).toBeVisible();
  await click("Sign out");
  await click("Register as a resident");
  await fill("Demo username", "orchid_guest");
  await fill("New password", residentPassword);
  await click("Create account");
  await expect(page.getByLabel("Demo account")).toHaveValue("orchid_guest");
  await fill("Password", residentPassword);
  await click("Sign in");
  await page.getByRole("tab", { name: "Hospitals" }).click();
  await fill("Search hospitals", "144411");
  await click("Search");
  await expect(page.getByRole("article")).toHaveCount(1);
  await hospital.getByRole("button", { name: "View drives" }).click();
  await expect(page.getByLabel("Clinic or district")).toHaveValue(
    "Orchid Demo",
  );
  await fill("Clinic or district", "144411");
  await click("Search");
  await hospital.getByRole("button", { name: "Book appointment" }).click();
  await expect(page.getByText("CONFIRMED", { exact: true })).toBeVisible();
});
