// /demo/styleguide (4.0 design reference): lazy route, noindex, not linked, zero /api requests,
// both themes at 1440 and 390 px, axe AA clean, direction switch A/B, stable scrollHeight at 390.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const KEY = "pideck-ui-theme";

async function seedTheme(page: Page, value: "light" | "dark") {
  await page.addInitScript(([key, v]) => {
    try { window.localStorage.setItem(key as string, v as string); } catch { /* blocked */ }
  }, [KEY, value] as const);
}

async function watchZeroApi(page: Page) {
  const apiRequests: string[] = [];
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (u.pathname.startsWith("/api/")) apiRequests.push(`${req.method()} ${u.pathname}`);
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

test.describe("/demo/styleguide (4.0 design reference)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const theme of ["dark", "light"] as const) {
    for (const [w, h, tag] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
      test(`renders in ${theme} at ${tag}, axe clean, zero API requests, noindex`, async ({ page }) => {
        await seedTheme(page, theme);
        await page.setViewportSize({ width: w, height: h });
        await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z"));
        const apiRequests = await watchZeroApi(page);

        await page.goto("/demo/styleguide");
        await expect(page.getByTestId("styleguide")).toBeVisible();
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");

        // both directions switchable, and axe runs on EVERY variant shown
        await expect(page.getByTestId("styleguide")).toHaveAttribute("data-direction", "a");
        await page.waitForTimeout(600);
        await assertAxeClean(page, `styleguide-${theme}-${tag}-dirA`);
        await page.getByTestId("sg-dir-b").click();
        await expect(page.getByTestId("styleguide")).toHaveAttribute("data-direction", "b");
        await page.waitForTimeout(600);
        await assertAxeClean(page, `styleguide-${theme}-${tag}-dirB`);
        await page.getByTestId("sg-dir-a").click();
        await expect(page.getByTestId("styleguide")).toHaveAttribute("data-direction", "a");

        // six screens + tokens + components present
        for (const id of ["sg-tokens", "sg-components", "sg-screen-shell", "sg-screen-fleet", "sg-screen-host", "sg-screen-alerts", "sg-screen-logs", "sg-screen-phone"]) {
          await expect(page.locator(`#${id}`)).toBeVisible();
        }
        await expect(page.getByTestId("sg-phone-link")).toHaveAttribute("href", "/demo/styleguide?embed=phone");
        // demo data really flows (fleet home shows the synthetic hosts; the phone frame repeats them)
        await expect(page.locator("#sg-screen-fleet").getByTestId("sg-host-local")).toBeVisible();
        await expect(page.locator("#sg-screen-fleet").getByTestId("sg-host-pi-media")).toBeVisible();

        await page.waitForTimeout(1200);
        await assertAxeClean(page, `styleguide-${theme}-${tag}`);
        expect(apiRequests, "styleguide made real /api requests").toEqual([]);
      });
    }
  }

  test("phone preview (?embed=phone) at a real 390 px viewport: axe clean, zero API requests", async ({ page }) => {
    await seedTheme(page, "dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z"));
    const apiRequests = await watchZeroApi(page);
    await page.goto("/demo/styleguide?embed=phone");
    await expect(page.getByTestId("styleguide-embed-phone")).toBeVisible();
    await expect(page.locator("[data-testid=\"sg-host-cards\"]")).toBeVisible();
    await page.waitForTimeout(1000);
    await assertAxeClean(page, "styleguide-embed-390");
    expect(apiRequests).toEqual([]);
  });

  test("is not linked from any app page", async ({ page }) => {
    await page.goto("/demo");
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(page.locator('a[href*="styleguide"]')).toHaveCount(0);
    await page.goto("/demo/hosts");
    await expect(page.locator('a[href*="styleguide"]')).toHaveCount(0);
    await page.goto("/");
    await expect(page.locator('a[href*="styleguide"]')).toHaveCount(0);
  });

  test("scrollHeight at 390 px is stable over 10 s", async ({ page }) => {
    await seedTheme(page, "dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z"));
    await page.goto("/demo/styleguide");
    await expect(page.getByTestId("styleguide")).toBeVisible();
    await page.waitForTimeout(1500);
    const h1 = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.waitForTimeout(10_000);
    const h2 = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(h2).toBe(h1);
  });
});
