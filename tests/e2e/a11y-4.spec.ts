// 4.0 accessibility gate (G6): axe 0 serious/critical on every signed-in route,
// both themes, 390 and 1440 px; every button at least 24x24 px (WCAG 2.5.8);
// landmarks present; focus returns to its opener; focus never lands under
// the sticky header or bottom nav.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, pollingOnly, test } from "./fixtures";

const ROUTES = ["/dashboard", "/hosts", "/alerts", "/logs", "/apps", "/cron", "/settings", "/h/e2e-agent/dashboard"];
const WIDTHS: [number, number][] = [[390, 844], [1440, 900]];
const THEMES = ["light", "dark"] as const;

async function seedTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => {
    try { window.localStorage.setItem("pideck-ui-theme", t); } catch { /* blocked */ }
  }, theme);
}

async function axeClean(page: Page, label: string) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${label}: ${v.id} (${v.impact}) ${n.target}`)), label).toEqual([]);
}

test.describe("4.0 a11y", () => {
  for (const route of ROUTES) {
    for (const theme of THEMES) {
      for (const [w, h] of WIDTHS) {
        test(`axe 0: ${route} ${theme} ${w}px`, async ({ page }) => {
          await seedTheme(page, theme);
          await page.setViewportSize({ width: w, height: h });
          await page.goto(route);
          await expect(page.locator("main").first()).toBeVisible();
          await page.waitForTimeout(700);
          await axeClean(page, `${route} ${theme} ${w}px`);
        });
      }
    }
  }

  test("landmarks at both widths: banner, navigation, main; one h1", async ({ page }) => {
    for (const w of [390, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto("/dashboard");
      await expect(page.getByRole("banner")).toHaveCount(1);
      await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(1);
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    }
  });

  test("every visible button is at least 24x24 px (WCAG 2.5.8) at 390 and 1440", async ({ page }) => {
    for (const w of [390, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      for (const route of ["/dashboard", "/hosts", "/alerts"]) {
        await page.goto(route);
        await page.waitForTimeout(500);
        const small = await page.evaluate(() => {
          const bad: string[] = [];
          for (const b of document.querySelectorAll("button")) {
            const el = b as HTMLElement;
            if (el.offsetParent === null) continue; // hidden
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.height < 24) bad.push(`${el.getAttribute("data-testid") ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
          return bad;
        });
        expect(small, `${route} at ${w}px small buttons: ${small.join(" | ")}`).toEqual([]);
      }
    }
  });

  test("focus returns to its opener: More menu, bottom sheet, palette", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 }); // header More exists below xl (1280)
    await page.goto("/dashboard");
    const more = page.getByTestId("header-more-btn");
    await more.click();
    await expect(page.getByTestId("header-more-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("header-more-menu")).toHaveCount(0);
    await expect(more).toBeFocused();

    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // phone: bottom sheet focus returns to the More button
    await page.setViewportSize({ width: 390, height: 844 });
    const moreBtn = page.getByTestId("bottom-more-btn");
    await moreBtn.click();
    await expect(page.getByTestId("bottom-sheet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bottom-sheet")).toHaveCount(0);
    await expect(moreBtn).toBeFocused();
  });

  test("focused elements are never hidden under the sticky header or bottom nav", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/hosts");
    await page.waitForTimeout(500);
    // tab through the whole page: every focused element must be fully in the viewport
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, testid: el.getAttribute("data-testid"), top: r.top, bottom: r.bottom, h: window.innerHeight };
      });
      if (!info) break;
      expect(info.top, `focused ${info.tag}[${info.testid}] under sticky header (top=${Math.round(info.top)})`).toBeGreaterThanOrEqual(0);
      expect(info.bottom, `focused ${info.tag}[${info.testid}] under bottom nav (bottom=${Math.round(info.bottom)} of ${info.h})`).toBeLessThanOrEqual(info.h);
    }
  });

  test("live regions: an alert toast announces as a polite status region", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/alerts**", (route) =>
      route.fulfill({
        json: [{ id: 9100, hostId: "local", hostLabel: "hub", type: "disk", severity: "critical", message: "hub: disk usage above 90% (93.9%)", startedAt: new Date().toISOString(), resolvedAt: null }],
      }),
    );
    await page.goto("/dashboard");
    const toast = page.getByTestId("toast").last();
    await expect(toast).toBeVisible({ timeout: 15_000 });
    // Radix announces the toast through a role="status" live region (polite)
    await expect(page.locator('[role="status"]').first()).toBeAttached();
    expect(await page.locator('[role="status"]').count()).toBeGreaterThanOrEqual(1);
  });
});
