// The audit log page (4.1): real entries on the hub, filters and exports in the demo, layout.
// SAFETY: GETs, and one failed sign-in from this test's own context.
import fs from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

test("the hub shows what was done, from Settings and the palette", async ({ page }) => {
  await page.request.get("/api/hostlogs").then(async (r) => {
    const logs = (await r.json()) as { id: string }[];
    if (logs.length) await page.request.get(`/api/hostlogs/${logs[0].id}?tail=10`);
  });
  await page.goto("/settings");
  await page.getByRole("link", { name: "Open the audit log" }).click();
  await expect(page).toHaveURL(/\/audit$/);
  await expect(page).toHaveTitle(/Audit log/);
  const rows = page.getByTestId("audit-row");
  await expect(rows.filter({ hasText: "auth.sign-in" }).first()).toBeVisible(); // this run signed in
  expect((await page.request.get("/api/audit.csv")).headers()["content-type"]).toContain("text/csv");

  await page.goto("/dashboard");
  await page.getByTestId("palette-button").click();
  await page.getByRole("combobox").fill("audit");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
});

for (const [width, colorScheme] of [[390, "dark"], [390, "light"], [768, "light"], [1024, "dark"], [1440, "light"], [1440, "dark"]] as const) {
  test(`filter, older entries and exports at ${width} px (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/demo/audit");
    const panel = page.getByTestId("audit-page");
    const rows = panel.getByTestId("audit-row");
    await expect(rows).toHaveCount(50);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/audit-${width}-${colorScheme}.png` });
    await panel.getByRole("button", { name: "Show older" }).click();
    await expect(rows).toHaveCount(100);
    // nothing wider than the panel, and no cell cut off
    const right = (await panel.boundingBox())!.x + (await panel.boundingBox())!.width;
    const cells = await rows.locator("td").evaluateAll((els) => els.slice(0, 120).map((e) => ({ left: e.getBoundingClientRect().left, right: e.getBoundingClientRect().right, cut: e.scrollWidth > e.clientWidth + 1, text: e.textContent })));
    expect(cells.filter((c) => c.left < 0 || c.right > right || c.cut)).toEqual([]);

    await panel.getByLabel("Area").selectOption("auth");
    await panel.getByLabel("Result").selectOption("failed");
    await expect(rows.first()).toContainText("not signed in");
    await expect(rows.filter({ hasNotText: "auth.sign-in" })).toHaveCount(0);
    await panel.getByLabel("Who, what or address").fill("nobody-like-this");
    await expect(page.getByTestId("audit-none")).toHaveText("No entries match this filter.");
    await expect(panel.getByRole("button", { name: "Export as CSV" })).toBeDisabled();
    await panel.getByLabel("Who, what or address").fill("203.0.113.");
    await expect(rows.first()).toBeVisible();
    const total = Number(/of (\d+) shown/.exec((await panel.getByTestId("records-shown").textContent())!)![1]);
    for (const [format, lines] of [["csv", total + 1], ["ndjson", total]] as const) {
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId(`export-${format}`).click()]);
      expect(fs.readFileSync(await download.path(), "utf8").trimEnd().split(/\r?\n/)).toHaveLength(lines);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect((await new AxeBuilder({ page }).include("[data-testid=audit-page]").analyze()).violations).toEqual([]);
  });
}
