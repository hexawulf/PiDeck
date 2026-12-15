// The live channel (S3): one server-sent event stream instead of polling.
// SAFETY: read-only; logs in and out with its own throwaway session.
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { expect, pollingOnly, test } from "./fixtures";

test.use({ viewport: { width: 1440, height: 900 } });

const POLLED = /^\/api\/(metrics\/|system\/info$|alerts$|hosts$|hosts\/|overview$|docker\/|pm2\/|services$)/;

/** Requests by path, and what came down the stream, seen from the browser (CDP). */
async function watch(page: Page) {
  const requests: string[] = [];
  const events: { name: string; topic?: string }[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  cdp.on("Network.eventSourceMessageReceived", (e) => events.push({ name: e.eventName, topic: (JSON.parse(e.data) as { t?: string }).t }));
  return {
    events,
    polls: () => requests.filter((p) => POLLED.test(p)),
    streams: () => requests.filter((p) => p === "/api/stream").length,
    count: (topic: string) => events.filter((e) => e.topic === topic).length,
    reset: () => { requests.length = 0; events.length = 0; },
  };
}
const streaming = (seen: Awaited<ReturnType<typeof watch>>, topic: string) => expect.poll(() => seen.count(topic)).toBeGreaterThan(0);

test("dashboard: values arrive on one stream, nothing is polled, Pause keeps only the alerts", async ({ page }) => {
  test.slow();
  const seen = await watch(page);
  await page.goto("/dashboard");
  await streaming(seen, "system/info");
  await page.waitForTimeout(1_000);
  expect(seen.streams()).toBeLessThanOrEqual(3);

  seen.reset();
  await page.waitForTimeout(16_000);
  expect(seen.polls()).toEqual([]);
  expect(seen.streams()).toBe(0);
  expect(seen.count("system/info")).toBeGreaterThanOrEqual(3); // every 5 s, as before
  expect(seen.count("alerts")).toBeGreaterThanOrEqual(2); // every 7 s

  // A widget scrolled into view joins the stream instead of polling.
  await page.locator('[data-widget="mounts"]').scrollIntoViewIfNeeded();
  await streaming(seen, "metrics/mounts");

  await page.getByRole("button", { name: "Pause auto-refresh" }).click();
  await page.waitForTimeout(4_000); // the paused topics are dropped after 3 s
  seen.reset();
  await page.waitForTimeout(15_000);
  expect([...new Set(seen.events.map((e) => e.topic).filter(Boolean))]).toEqual(["alerts"]);
  expect(seen.polls()).toEqual([]);
  await page.getByRole("button", { name: "Refresh", exact: true }).click(); // still works
  await expect.poll(() => seen.polls()).toContain("/api/system/info");
  await page.getByRole("button", { name: "Resume auto-refresh" }).click();
  await streaming(seen, "system/info");
});

test("Slow slows the stream", async ({ page }) => {
  test.slow();
  const seen = await watch(page);
  await page.goto("/dashboard");
  await streaming(seen, "system/info");
  await page.getByRole("group", { name: "Refresh speed" }).getByRole("button", { name: "Slow" }).click();
  await expect.poll(() => seen.streams()).toBeGreaterThan(1);
  await page.waitForTimeout(1_500);
  seen.reset();
  await page.waitForTimeout(20_000);
  expect(seen.count("system/info")).toBeLessThanOrEqual(1);
  expect(seen.polls()).toEqual([]);
});

test("remote, offline and overview pages are streamed too", async ({ page }) => {
  const seen = await watch(page);
  const streamUrls: string[] = [];
  page.on("request", (r) => r.url().includes("/api/stream") && streamUrls.push(r.url()));
  await page.goto("/h/e2e-agent/dashboard");
  await page.locator('[data-widget="ram"]').scrollIntoViewIfNeeded();
  await streaming(seen, "metrics/ram");
  expect(streamUrls.at(-1)).toContain("host=e2e-agent");
  await expect(page.locator('[data-widget="ram"]')).toContainText(/GB|MB/);

  seen.reset();
  await page.goto("/h/e2e-offline/dashboard");
  await streaming(seen, "system/info");
  await expect(page.locator('[data-widget="cpu"] [data-host-problem="offline"]')).toBeVisible();

  seen.reset();
  await page.goto("/hosts");
  await streaming(seen, "overview");
  await expect(page.getByTestId("host-tile-e2e-agent")).toHaveAttribute("data-status", "online");
});

test("stream blocked: the page polls; stream back: it stops polling again", async ({ page }) => {
  test.slow();
  await pollingOnly(page);
  const seen = await watch(page);
  await page.goto("/dashboard");
  await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
  await page.waitForTimeout(1_000);
  seen.reset();
  await expect.poll(() => seen.polls().filter((p) => p === "/api/system/info").length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect(page.locator("[data-widget] [role=alert]")).toHaveCount(0);

  await page.unrouteAll();
  await expect.poll(() => seen.count("system/info"), { timeout: 60_000 }).toBeGreaterThan(0); // next retry
  seen.reset();
  await page.waitForTimeout(8_000);
  expect(seen.polls()).toEqual([]);
});

test("two tabs: signing out in one ends the other's stream and signs it out at once", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { "X-Forwarded-Proto": "https" }, viewport: { width: 1440, height: 900 } });
  const login = await ctx.request.post("/api/auth/login", { data: { password: fs.readFileSync(".e2e/password", "utf8").trim() }, headers: { Origin: baseURL! } });
  expect(login.ok()).toBe(true);
  const [a, b] = [await ctx.newPage(), await ctx.newPage()];
  const seen = await watch(b);
  for (const p of [a, b]) await p.goto("/dashboard");
  await streaming(seen, "system/info");
  await a.getByRole("button", { name: "Logout" }).click();
  await expect(a).not.toHaveURL(/dashboard/);
  await expect(b).not.toHaveURL(/dashboard/, { timeout: 12_000 }); // its first poll after the stream ended
  expect((await ctx.request.get("/api/stream?topics=alerts")).status()).toBe(401);
  await ctx.close();
});
