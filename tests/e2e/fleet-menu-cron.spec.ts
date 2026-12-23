// The menu on a Fleet card, and cron schedules in words (4.1).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pollingOnly } from "./fixtures";

/** The whole page by the rules of the other tests here; `strict`, the part that is new also by WCAG 2.1. */
const serious = async (page: Page, strict: string) => [
  ...(await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations,
  ...(await new AxeBuilder({ page }).include(strict).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations,
].filter((v) => v.impact === "serious" || v.impact === "critical");
/** In the window, and the topmost thing in its middle and near its corners (7 px in: they are round). */
const reachable = (el: Locator) => el.evaluate((node) => {
  const r = node.getBoundingClientRect();
  const points = [[r.left + 7, r.top + 7], [r.right - 7, r.bottom - 7], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
  return r.left >= 0 && r.right <= document.documentElement.clientWidth && points.every(([x, y]) => node.contains(document.elementFromPoint(x, y)));
});

test.beforeEach(async ({ page }) => {
  await pollingOnly(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
});

for (const width of [390, 1440]) for (const colorScheme of ["dark", "light"] as const) {
  test(`every card's menu is whole and on top at ${width} px (${colorScheme})`, async ({ page }) => {
    await page.route((url) => url.pathname === "/api/alerts", (r) => r.fulfill({ json: [] })); // no pop-up in between
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/hosts");
    const buttons = page.locator("[data-testid^=tile-menu-]");
    await expect(buttons.first()).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /redacted log lines/ })).toHaveCount(0);
    for (let i = 0; i < (await buttons.count()); i++) {
      for (const block of ["start", "center", "end"] as const) {
        await buttons.nth(i).evaluate((el, b) => { el.scrollIntoView({ block: b }); if (b === "start") scrollBy(0, -140); if (b === "end") scrollBy(0, 80); }, block);
        await buttons.nth(i).click();
        const items = page.getByRole("menu").locator("[role^=menuitem]");
        for (const item of await items.all()) expect(await reachable(item), `card ${i}, ${block}`).toBe(true);
        if (i === 0 && block === "center") {
          expect(await serious(page, "[data-testid=hosts-overview]")).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fleet-menu-${width}-${colorScheme}.png` });
        }
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
      }
    }
  });
}

test("the menu works with the keyboard alone, and sends what was chosen", async ({ page }) => {
  const sent: unknown[] = [];
  await page.route("**/api/diagnostics/bundle", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  await page.route("**/api/quiet-windows", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 500, json: { message: "no quiet today" } }) : r.fallback()));
  await page.goto("/hosts");
  const button = page.getByTestId("tile-menu-local");
  await button.focus();
  await page.keyboard.press("ArrowDown");
  const items = page.getByRole("menu", { name: /^More for / }).locator("[role^=menuitem]");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.nth(2)).toBeFocused();
  await expect(items.nth(2)).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Space"); // stays open, so the next choice can follow
  await expect(items.nth(2)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  const download = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  expect((await download).suggestedFilename()).toBe("pideck-diagnostic-local.json");
  expect(sent).toEqual([{ hostId: "local", includeLogs: true, lines: 50, hours: 24 }]);
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await button.click();
  await page.getByRole("heading", { level: 1 }).first().click();
  await expect(page.getByRole("menu")).toHaveCount(0); // a click beside it closes it
  await button.click();
  await items.nth(0).click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't start quiet window" })).toBeVisible();
});

test("cron jobs show their schedule in words", async ({ page }) => {
  await page.goto("/demo/cron");
  const words = page.getByTestId("cron-text");
  await expect(words.filter({ hasText: "Every 5 minutes" })).toBeVisible();
  await expect(words.filter({ hasText: "Every hour at minute 15" })).toBeVisible();
  await expect(words.filter({ hasText: "Every day at 04:30" })).toBeVisible();
  await expect(words.filter({ hasText: "Every Sunday at 02:00" })).toBeVisible();
  await expect(words.filter({ hasText: "On day 1 of every month at 05:00" })).toBeVisible();
  await expect(words.filter({ hasText: "When the system starts" })).toBeVisible();
  expect(await serious(page, "main")).toEqual([]);
  if (process.env.SHOTS) for (const [w, scheme] of [[390, "light"], [1440, "dark"]] as const) {
    await page.setViewportSize({ width: w, height: 844 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${process.env.SHOTS}/cron-text-${w}-${scheme}.png` });
  }
});
