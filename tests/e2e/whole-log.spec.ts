// Search and download of a whole hub log, also packed (4.1).
// SAFETY: read-only GETs; the only writes are two small fixture logs in the
// server's logs dir, removed afterwards.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

const LOGS_DIR = process.env.PIDECK_LOGS_DIR || path.join(process.env.HOME || os.homedir(), "logs");
const NAME = `pideck-e2e-whole-${process.pid}.log`;
const files = [path.join(LOGS_DIR, NAME), path.join(LOGS_DIR, `${NAME}.2.gz`)];
const idOf = (name: string) => `home_${name.replace(/[^a-zA-Z0-9]/g, "_")}`;
const LINES = Array.from({ length: 8000 }, (_, i) => (i === 41 ? "needle near the start token=e2e-not-a-real-secret" : `line ${i + 1} ok`));

test.beforeAll(() => {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  fs.writeFileSync(files[0], `${LINES.join("\n")}\n`);
  fs.writeFileSync(files[1], zlib.gzipSync(`${LINES.join("\n")}\n`));
});
test.afterAll(() => files.forEach((f) => fs.rmSync(f, { force: true })));

for (const name of [NAME, `${NAME}.2.gz`]) {
  test(`search and download all of ${name.endsWith(".gz") ? "a packed log" : "a log"}`, async ({ page }) => {
    await page.goto(`/logs?log=${idOf(name)}`);
    const pane = page.getByTestId("virtual-log-viewport");
    await expect(pane).toContainText("line 7001 ok");
    await expect(page.getByTestId("truncated")).toContainText("Older lines are not shown");

    // The end of the log doesn't have it; the whole log does.
    await page.getByLabel("Filter log lines").fill("NEEDLE");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(pane).toContainText("No matches in the lines read");
    await page.getByTestId("search-whole-log").click();
    await expect(page.getByTestId("whole-search")).toContainText("“NEEDLE” in the whole log: 1 match in 8,000 lines.");
    await expect(page.getByTestId("log-line")).toHaveText(["42  needle near the start token=[REDACTED]"]);

    await page.getByRole("button", { name: "Back to the end of the log" }).click();
    await expect(page.getByTestId("whole-search")).toHaveCount(0);

    // Part of a secret finds nothing.
    await page.getByLabel("Filter log lines").fill("not-a-real");
    await page.getByTestId("search-whole-log").click();
    await expect(page.getByTestId("whole-search")).toContainText("no matches in 8,000 lines");

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-whole-log").click()]);
    expect(download.suggestedFilename()).toBe(name.replace(/\.gz$/, ""));
    const saved = fs.readFileSync(await download.path(), "utf8");
    expect(saved).toBe(`${LINES.join("\n")}\n`.replace("e2e-not-a-real-secret", "[REDACTED]"));
    await expect(page.getByRole("button", { name: "Follow", exact: true })).toBeEnabled({ enabled: !name.endsWith(".gz") });
  });
}

for (const [width, colorScheme] of [[390, "dark"], [1440, "light"]] as const) {
  test(`the demo answers too; controls fit at ${width} px (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/demo/logs?log=nginx_access_log_2_gz");
    await page.getByLabel("Filter log lines").fill("502");
    await page.getByTestId("search-whole-log").click();
    await expect(page.getByTestId("whole-search")).toContainText("“502” in the whole log:");
    await expect(page.getByTestId("log-line").first()).toContainText("[REDACTED]");
    for (const id of ["search-whole-log", "download-whole-log"]) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    // The list scrolls in itself and never lies under the viewer; every button of the viewer is inside its card.
    const layout = await page.getByTestId("search-whole-log").evaluate((el) => {
      const list = document.querySelector('input[placeholder="Search logs..."]')!.closest(".flex-shrink-0.transition-all")!;
      const lastItem = Array.from(list.querySelectorAll(".custom-scrollbar button")).at(-1)!;
      lastItem.scrollIntoView({ block: "nearest" });
      const last = lastItem.getBoundingClientRect(), box = list.getBoundingClientRect();
      const buttons = Array.from(el.closest(".gap-3")!.querySelectorAll("button, a")).map((b) => b.getBoundingClientRect());
      return { listInside: last.bottom <= box.bottom + 1, right: Math.max(...buttons.map((b) => b.right)), cardRight: el.closest(".h-full")!.getBoundingClientRect().right };
    });
    expect(layout.listInside).toBe(true);
    expect(layout.right).toBeLessThanOrEqual(layout.cardRight - 8);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-whole-log").click()]);
    expect(fs.readFileSync(await download.path(), "utf8").split("\n")).toHaveLength(2001);
    await expect(page.locator('a[href^="/api/"]')).toHaveCount(0); // a link opened in a new tab would ask the real hub
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/whole-log-${width}-${colorScheme}.png` });
  });
}

test("units and containers of the hub: same list, no whole-file buttons", async ({ page }) => {
  await page.goto("/demo/logs");
  await page.getByRole("button", { name: /pideck · journal/ }).click();
  await expect(page.getByTestId("log-line").first()).toBeVisible();
  await expect(page.getByTestId("search-whole-log")).toHaveCount(0);
  await expect(page.getByTestId("download-whole-log")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Follow", exact: true })).toBeEnabled();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hub-sources.png` });
});
