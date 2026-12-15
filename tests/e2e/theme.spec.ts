// Theme E2E. SAFETY: only tab links and the theme toggle are ever clicked —
// never restart/stop/reboot/update controls (and ./fixtures blocks them anyway).
//
//  no-flash ─ bundle blocked → only the inline script can set <html class>
//  toggle   ─ click → class + storage flip → reload persists
//  system   ─ OS change while "system" → class follows
//  pages    ─ every page × theme: axe AA contrast, screenshot, no CSP violation
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const KEY = "pideck-ui-theme";
const TABS = ["Dashboard", "Logs", "Apps", "Cron", "Settings"] as const;

async function seedTheme(page: Page, value: string | null, throwOnRead = false) {
  await page.addInitScript(([key, v, t]) => {
    if (t) {
      Storage.prototype.getItem = () => { throw new Error("blocked"); };
      return;
    }
    if (v === null) localStorage.removeItem(key as string);
    else localStorage.setItem(key as string, v as string);
  }, [KEY, value, throwOnRead] as const);
}

type CspWindow = Window & { __csp?: string[] };

async function collectCspViolations(page: Page) {
  await page.addInitScript(() => {
    const win = window as CspWindow;
    win.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      win.__csp?.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
}

const htmlClass = (page: Page) => page.evaluate(() => document.documentElement.className);
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe("no-flash script (React bundle blocked)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  const cases: [string | null, "light" | "dark", string][] = [
    ["light", "dark", "light"], ["dark", "light", "dark"],
    ["system", "dark", "dark"], ["system", "light", "light"],
    [null, "dark", "dark"], [null, "light", "light"],
  ];
  for (const [stored, os, expected] of cases) {
    test(`stored=${stored} os=${os} → ${expected}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: os });
      await seedTheme(page, stored);
      await page.route("**/assets/*.js", (r) => r.abort());
      await page.goto("/login");
      expect(await htmlClass(page)).toBe(expected);
    });
  }

  test("localStorage throwing falls back to the OS", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await seedTheme(page, null, true);
    await page.route("**/assets/*.js", (r) => r.abort());
    await page.goto("/login");
    expect(await htmlClass(page)).toBe("dark");
  });
});

test.describe("toggle", () => {
  for (const path of ["/login", "/dashboard", "/settings"]) {
    test(`flips and persists on ${path}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light" });
      await page.goto(path);
      const toggle = page.getByTestId("theme-toggle");
      await expect(toggle).toBeVisible();
      const before = await htmlClass(page);
      const bgBefore = await bodyBg(page);
      await toggle.click();
      const after = await htmlClass(page);
      expect(after).not.toBe(before);
      expect(await bodyBg(page)).not.toBe(bgBefore);
      expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(after);
      await page.reload();
      expect(await htmlClass(page)).toBe(after);
    });
  }
});

test("follows OS changes while on system", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await seedTheme(page, "system");
  await page.goto("/dashboard");
  expect(await htmlClass(page)).toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => htmlClass(page)).toBe("dark");
});

test("CSP header is served with the inline-script hash", async ({ request }) => {
  const res = await request.get("/login");
  const csp = res.headers()["content-security-policy-report-only"] ?? res.headers()["content-security-policy"];
  expect(csp).toBeTruthy();
  expect(csp).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
});

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await collectCspViolations(page);
      await seedTheme(page, theme);
    });

    async function audit(page: Page, name: string) {
      expect(await htmlClass(page)).toBe(theme);
      await page.screenshot({ path: `test-results/screens/${theme}-${name}.png`, fullPage: true });
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      const contrast = axe.violations.filter((v) => v.id === "color-contrast");
      expect(contrast.flatMap((v) => v.nodes.map((n) => `${n.target} — ${n.failureSummary}`))).toEqual([]);
      expect(await page.evaluate(() => (window as CspWindow).__csp)).toEqual([]);
    }

    test("login", async ({ browser }) => {
      const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { "X-Forwarded-Proto": "https" } });
      const page = await ctx.newPage();
      await collectCspViolations(page);
      await seedTheme(page, theme);
      await page.goto("/login");
      await audit(page, "login");
      await ctx.close();
    });

    for (const tab of TABS) {
      test(`dashboard › ${tab}`, async ({ page }) => {
        await page.goto("/dashboard");
        await page.getByTestId("section-tabs").getByRole("link", { name: tab, exact: true }).click();
        await page.waitForLoadState("networkidle");
        await audit(page, `tab-${tab.toLowerCase()}`);
      });
    }
  });
}

test("chart strokes follow the theme", async ({ page }) => {
  // Canvas has no DOM nodes to select, so read what is really drawn: the live
  // uPlot instance resolves each series stroke from the --pi-* tokens at draw
  // time, and those token pixels are present on the canvas.
  const readChart = () =>
    page.locator('[data-widget="disk-io"] [data-chart-root]').evaluate((el) => {
      const u = (el as unknown as { __uplot?: { series: { stroke: string | ((self: unknown, i: number) => string) }[] } }).__uplot;
      if (!u) return null;
      const s = u.series[1].stroke;
      const stroke = (typeof s === "function" ? s(u, 1) : s) as string;
      const probe = document.createElement("div");
      probe.style.color = stroke;
      document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      const [r, g, b] = rgb.match(/\d+/g)!.map(Number);
      const canvas = el.querySelector("canvas") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d")!;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let hits = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i + 3] > 200 && Math.abs(img[i] - r) < 12 && Math.abs(img[i + 1] - g) < 12 && Math.abs(img[i + 2] - b) < 12) hits++;
      }
      return { stroke, hits };
    });
  await seedTheme(page, "light");
  await page.goto("/dashboard");
  await expect(page.locator('[data-widget="disk-io"] [data-chart-root] canvas').first()).toBeVisible({ timeout: 30_000 });
  const light = await readChart();
  expect(light).not.toBeNull();
  expect(light!.hits).toBeGreaterThan(0); // the token colour is really drawn
  const tokenLight = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pi-chart-1").trim());
  expect(light!.stroke).toBe(tokenLight);
  await page.getByTestId("theme-toggle").click();
  await expect.poll(async () => (await readChart())?.stroke).not.toBe(light!.stroke);
  const dark = await readChart();
  const tokenDark = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pi-chart-1").trim());
  expect(dark!.stroke).toBe(tokenDark); // re-resolved from the tokens, not a hardcoded colour
  expect(dark!.hits).toBeGreaterThan(0);
  expect(light!.stroke).not.toMatch(/^rgb\(0, 0, 0\)$/); // var() resolved, not default black
});
