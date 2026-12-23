// The History tab of the Alerts page (4.1): filters, older pages, CSV, layout.
import fs from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

test("the hub answers with its own history", async ({ page }) => {
  await page.goto("/alerts");
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/alerts/history");
  await page.getByRole("link", { name: "History", exact: true }).click();
  expect((await answer).status()).toBe(200);
  await expect(page).toHaveURL(/\/alerts\?tab=history$/);
  await expect(page.getByTestId("alert-history")).toBeVisible();
  await expect(page.getByTestId("alert-history").getByRole("alert")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Quiet windows" })).toBeVisible();
  const csv = await page.request.get("/api/alerts/history.csv");
  expect(csv.headers()["content-type"]).toContain("text/csv");
});

for (const [width, colorScheme] of [[390, "dark"], [390, "light"], [768, "light"], [1024, "dark"], [1440, "light"], [1440, "dark"]] as const) {
  test(`filter, older alerts and export at ${width} px (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/demo/alerts?tab=history");
    const panel = page.getByTestId("alert-history");
    const rows = panel.getByTestId("alert-history-row");
    await expect(rows).toHaveCount(50);
    await expect(rows.filter({ hasText: "still open" }).first()).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/alert-history-${width}-${colorScheme}.png` });
    await page.getByRole("button", { name: "Show older" }).click();
    await expect(rows).toHaveCount(100);
    // nothing wider than the panel, and no cell cut off
    const right = (await panel.boundingBox())!.x + (await panel.boundingBox())!.width;
    const cells = await rows.locator("td").evaluateAll((els) => els.slice(0, 120).map((e) => ({ left: e.getBoundingClientRect().left, right: e.getBoundingClientRect().right, cut: e.scrollWidth > e.clientWidth + 1, text: e.textContent })));
    expect(cells.filter((c) => c.left < 0 || c.right > right || c.cut)).toEqual([]);

    await panel.getByLabel("Host").selectOption("vps-edge");
    await panel.getByLabel("Severity").selectOption("critical");
    await expect(rows.first()).toContainText("vps-edge: offline since");
    await expect(rows.filter({ hasNotText: "vps-edge" })).toHaveCount(0);
    await panel.getByLabel("Time").selectOption("days");
    await panel.getByLabel("From").fill("2001-01-01");
    await panel.getByLabel("To", { exact: true }).fill("2001-01-02");
    await expect(page.getByTestId("alert-history-none")).toHaveText("No alerts match this filter.");
    await expect(page.getByRole("button", { name: "Export as CSV" })).toBeDisabled();
    await panel.getByLabel("Time").selectOption("30");
    await expect(rows.first()).toBeVisible();
    const shown = Number(/of (\d+) shown/.exec((await page.getByTestId("records-shown").textContent())!)![1]);

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-csv").click()]);
    const lines = fs.readFileSync(await download.path(), "utf8").trimEnd().split("\r\n");
    expect(lines).toHaveLength(shown + 1);
    expect(lines[0]).toContain("started,ended,duration_seconds,host");

    // everything inside the page, nothing wider than the screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page }).include("[data-testid=alerts-page]").analyze();
    expect(axe.violations).toEqual([]);
  });
}
