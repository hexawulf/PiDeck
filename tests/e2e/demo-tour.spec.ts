// 4.0 five-step demo tour: starts only in a real browser (navigator.webdriver
// is true under Playwright, so every other spec and the visual screenshots
// never see it), advances through five steps, and dismissal persists in the
// isolated demo prefs store.
import type { Browser } from "@playwright/test";
import { expect, test } from "./fixtures";

async function demoContext(browser: Browser, { realBrowser = false }: { realBrowser?: boolean } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: { cookies: [], origins: [] },
  });
  if (realBrowser) {
    // Pretend to be a real browser: the tour's only guard is navigator.webdriver.
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
    });
  }
  return ctx;
}

test.describe("demo tour", () => {
  test("never starts under automation (webdriver)", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/demo");
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(page.getByTestId("tour-card")).toHaveCount(0);
    await ctx.close();
  });

  test("five steps, Next advances, Done dismisses and persists across reloads", async ({ browser, baseURL }) => {
    const ctx = await demoContext(browser, { realBrowser: true });
    const page = await ctx.newPage();
    await page.goto(`${baseURL}/demo`);
    const card = page.getByTestId("tour-card");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("tour-step-indicator")).toHaveText("1 / 5");
    await expect(page.getByTestId("tour-title")).toContainText("Synthetic demo");
    await expect(page.getByTestId("tour-spotlight")).toBeVisible();

    const titles = ["One navigation", "Switch hosts", "Live widgets", "Ctrl/⌘+K for the rest"];
    for (const t of titles) {
      await page.getByTestId("tour-next").click();
      await expect(page.getByTestId("tour-title")).toContainText(t);
      await page.waitForTimeout(400); // the target is measured again 300 ms after a step
      await expect(page.getByTestId("tour-spotlight"), `step "${t}" must find its target`).toBeVisible();
    }
    await expect(page.getByTestId("tour-step-indicator")).toHaveText("5 / 5");
    await expect(page.getByTestId("tour-next")).toHaveText("Done");
    await page.getByTestId("tour-next").click();
    await expect(card).toHaveCount(0);

    // dismissed state lives in the demo store only (pideck.demo.*), survives reload
    await page.reload();
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(card).toHaveCount(0);
    const keys = await page.evaluate(() => Object.keys(window.localStorage));
    expect(keys).toContain("pideck.demo.tour-dismissed");
    expect(keys.some((k) => k.startsWith("pideck:prefs"))).toBe(false);
    await ctx.close();
  });

  test("Skip dismisses immediately and Escape dismisses", async ({ browser, baseURL }) => {
    let ctx = await demoContext(browser, { realBrowser: true });
    let page = await ctx.newPage();
    await page.goto(`${baseURL}/demo`);
    await page.getByTestId("tour-skip").click();
    await expect(page.getByTestId("tour-card")).toHaveCount(0);
    await ctx.close();

    ctx = await demoContext(browser, { realBrowser: true });
    page = await ctx.newPage();
    await page.goto(`${baseURL}/demo`);
    await expect(page.getByTestId("tour-card")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tour-card")).toHaveCount(0);
    await ctx.close();
  });

  test("renders at 390 px without horizontal overflow", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: { cookies: [], origins: [] },
    });
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
    });
    const page = await ctx.newPage();
    await page.goto(`${baseURL}/demo`);
    await expect(page.getByTestId("tour-card")).toBeVisible();
    const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollW).toBeLessThanOrEqual(390);
    const h0 = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.waitForTimeout(1000);
    const h1 = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(h1).toBe(h0);
    await ctx.close();
  });
});
