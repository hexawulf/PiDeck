// Follow on the hub's Logs tab (4.1): only new lines travel, rotation is said.
// SAFETY: read-only GETs; the only writes are small fixture logs in the
// server's logs dir, removed afterwards.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "./fixtures";

const LOGS_DIR = process.env.PIDECK_LOGS_DIR || path.join(process.env.HOME || os.homedir(), "logs");
const NAME = `pideck-e2e-follow-${process.pid}.log`;
const FILE = path.join(LOGS_DIR, NAME);
test.beforeAll(() => {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  fs.writeFileSync(FILE, Array.from({ length: 500 }, (_, i) => `line ${i + 1}\n`).join(""));
});
test.afterAll(() => [FILE, `${FILE}.1`].forEach((f) => fs.rmSync(f, { force: true })));

test("follow gets new lines only, survives a rotation, and applies a filter", async ({ page }) => {
  const sizes: { after: boolean; bytes: number }[] = [];
  page.on("response", async (res) => {
    if (res.url().includes("/follow?")) sizes.push({ after: res.url().includes("after="), bytes: (await res.body().catch(() => Buffer.alloc(0))).length });
  });
  await page.goto(`/logs?log=home_${NAME.replace(/[^a-zA-Z0-9]/g, "_")}`);
  await expect(page.getByTestId("log-line-count")).toHaveText("500 lines");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

  const pane = page.getByTestId("virtual-log-viewport");
  await expect.poll(() => sizes.filter((s) => s.after).length, { timeout: 10_000 }).toBeGreaterThan(0);
  fs.appendFileSync(FILE, "brand new line token=e2e-not-a-real-secret\n");
  await expect(pane).toContainText("brand new line token=[REDACTED]", { timeout: 10_000 });
  await expect(page.getByTestId("log-line-count")).toHaveText("501 lines");
  expect(Math.max(...sizes.filter((s) => s.after).map((s) => s.bytes))).toBeLessThan(1000);

  fs.renameSync(FILE, `${FILE}.1`);
  fs.writeFileSync(FILE, "first line of the new file\nneedle\n");
  await expect(page.getByTestId("follow-note")).toContainText("The log was rotated", { timeout: 10_000 });
  await expect(page.getByTestId("log-line")).toHaveText(["first line of the new file", "needle"]);

  await page.getByLabel("Filter log lines").fill("needle");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("log-line")).toHaveText(["needle"]);
  fs.appendFileSync(FILE, "other\nneedle two\n");
  await expect(page.getByTestId("log-line")).toHaveText(["needle", "needle two"], { timeout: 10_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Follow", exact: true })).toBeVisible();
});

test("the demo can be followed", async ({ page }) => {
  await page.goto("/demo/logs?log=app_backup");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await page.waitForTimeout(3500);
  await expect(page.getByTestId("log-line").first()).toBeVisible();
  await expect(page.getByTestId("follow-note")).toHaveCount(0);
});
