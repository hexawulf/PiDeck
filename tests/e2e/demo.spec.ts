// Full interactive synthetic demo (/demo and /demo/*) isolation, accessibility, and session tests.
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function watchZeroApi(page: Page) {
  const apiRequests: string[] = [];
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (u.pathname.startsWith("/api/")) {
      apiRequests.push(`${req.method()} ${u.pathname}`);
    }
  });
  await page.route("**/api/**", (route) => {
    apiRequests.push(`ROUTE ${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.abort();
  });
  return apiRequests;
}

async function assertAxeClean(page: Page, contextLabel: string) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    serious.flatMap((v) => v.nodes.map((n) => `${contextLabel}: ${v.id} (${v.impact}) ${n.target}`)),
  ).toEqual([]);
}

test.describe("synthetic interactive demo", () => {
  test("full walk of tabs, remote host deep links, logs, palette, About, and read-only mutation with ZERO /api requests", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({
      baseURL,
      extraHTTPHeaders: { "X-Forwarded-Proto": "https" },
      viewport: { width: 1440, height: 900 },
      storageState: { cookies: [], origins: [] },
    });
    const page = await ctx.newPage();
    const apiRequests = await watchZeroApi(page);

    // 1) /demo opens the real Dashboard with the persistent banner
    await page.goto("/demo");
    await expect(page.getByTestId("demo-banner")).toContainText("Synthetic demo · read-only · no data leaves your browser");
    await expect(page.getByTestId("demo-banner").getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
    await expect(page.locator('[data-widget="system-info"]')).toContainText("hub");
    await assertAxeClean(page, "demo-dashboard-1440");

    // 2) /demo/hosts fleet overview shows all 4 synthetic hosts
    await page.goto("/demo/hosts");
    await expect(page.getByTestId("host-tile-local")).toBeVisible();
    await expect(page.getByTestId("host-tile-pi-media")).toBeVisible();
    await expect(page.getByTestId("host-tile-vps-edge")).toBeVisible();
    await expect(page.getByTestId("host-tile-nas")).toBeVisible();

    // 3) Deep link to remote host pi-media dashboard & logs (with redacted secrets)
    await page.goto("/demo/h/pi-media/dashboard");
    await expect(page.locator('[data-widget="system-info"]')).toContainText("pi-media");
    await page.goto("/demo/h/pi-media/logs");
    await expect(page.getByRole("button", { name: "media-sync" })).toBeVisible();
    await page.getByRole("button", { name: "media-sync" }).click();
    await expect(page.locator("[data-redacted]").first()).toBeVisible();

    // 4) Hub Logs, Apps, Cron, Settings tabs
    await page.goto("/demo/logs");
    await expect(page.getByText("Nightly Backup Log")).toBeVisible();
    await page.goto("/demo/apps");
    await expect(page.getByTestId("services-card")).toBeVisible();
    await expect(page.getByRole("heading", { name: "uptime-kuma" })).toBeVisible();
    await page.goto("/demo/cron");
    await expect(page.getByText("Daily PostgreSQL backup")).toBeVisible();
    await page.goto("/demo/settings");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // 5) Command palette (Ctrl+K) works inside /demo
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("combobox")).toBeVisible();
    await page.keyboard.press("Escape");

    // 6) Read-only mutation shows toast and changes nothing
    await page.goto("/demo/hosts");
    await page.getByRole("button", { name: "Save alert policies" }).click();
    await expect(page.getByText("Demo is read-only").first()).toBeVisible();

    // 7) About modal opens cleanly
    await page.getByRole("button", { name: "About PiDeck" }).click();
    await expect(page.getByRole("heading", { name: "About PiDeck" })).toBeVisible();
    await page.keyboard.press("Escape");

    expect(apiRequests).toEqual([]);
    await ctx.close();
  });

  for (const theme of ["light", "dark"] as const) {
    for (const width of [1440, 390] as const) {
      test(`demo renders axe-clean with 0 /api calls (${theme}, ${width}px)`, async ({ browser, baseURL }) => {
        const ctx = await browser.newContext({
          baseURL,
          extraHTTPHeaders: { "X-Forwarded-Proto": "https" },
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: theme,
          storageState: { cookies: [], origins: [] },
        });
        const page = await ctx.newPage();
        const apiRequests = await watchZeroApi(page);

        await page.goto("/demo");
        await expect(page.getByTestId("demo-banner")).toBeVisible();
        await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        await assertAxeClean(page, `demo-${theme}-${width}`);

        if (process.env.DEMO_SHOTS_DIR) {
          await page.screenshot({
            path: path.join(process.env.DEMO_SHOTS_DIR, `demo-dashboard-${theme}-${width}.png`),
            fullPage: false,
          });
          await page.goto("/demo/hosts");
          await expect(page.getByTestId("host-tile-local")).toBeVisible();
          await page.screenshot({
            path: path.join(process.env.DEMO_SHOTS_DIR, `demo-hosts-${theme}-${width}.png`),
            fullPage: false,
          });
        }

        expect(apiRequests).toEqual([]);
        await ctx.close();
      });
    }
  }

  test("signed-in user visiting /demo leaves real session and prefs untouched (two contexts)", async ({ page, browser, baseURL }) => {
    // Context 1 (authenticated): set custom real pref (`speed: "slow"`) on /settings
    await page.goto("/settings");
    await page.getByLabel("Slow (×5)").check();
    const prefsBefore = await page.evaluate(() => localStorage.getItem("pideck:prefs:v1"));
    expect(prefsBefore).toContain('"speed":"slow"');

    // Visit /demo in the same signed-in browser context, change demo density & speed
    await page.goto("/demo/settings");
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await page.getByLabel("Compact").check();
    await page.getByLabel("Relaxed (×2)").check();

    // Return to real /dashboard: session still valid, real prefs unchanged
    await page.goto("/dashboard");
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);
    await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
    const prefsAfter = await page.evaluate(() => localStorage.getItem("pideck:prefs:v1"));
    expect(prefsAfter).toBe(prefsBefore);
    // Clean up custom speed pref for subsequent tests
    await page.evaluate(() => localStorage.removeItem("pideck:prefs:v1"));

    // Context 2 (separate anonymous context): visits /demo with zero /api calls
    const anonCtx: BrowserContext = await browser.newContext({
      baseURL,
      extraHTTPHeaders: { "X-Forwarded-Proto": "https" },
      storageState: { cookies: [], origins: [] },
    });
    const anonPage = await anonCtx.newPage();
    const anonApi = await watchZeroApi(anonPage);
    await anonPage.goto("/demo");
    await expect(anonPage.getByTestId("demo-banner")).toBeVisible();
    await expect(anonPage.locator('[data-widget="cpu"]')).toBeVisible();
    expect(anonApi).toEqual([]);
    await anonCtx.close();
  });
});
