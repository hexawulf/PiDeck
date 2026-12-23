// S8 (perf/shell): parts that load on demand (toaster, migration banner, About
// dialog, confirm dialog) must not cause layout shift, must not steal focus, and
// the palette's first keystroke must not be lost while its chunk loads.
// /demo is used because it makes zero /api calls: any layout shift there comes
// from on-demand chunks mounting, not from data.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

type ClsWindow = Window & {
  __cls?: number;
  __clsEntries?: { value: number; sources: string[] }[];
};

async function watchLayoutShift(page: Page) {
  await page.addInitScript(() => {
    const w = window as ClsWindow;
    w.__cls = 0;
    w.__clsEntries = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const le = e as PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node }[] };
        if (le.hadRecentInput) continue;
        w.__cls = (w.__cls ?? 0) + le.value;
        w.__clsEntries!.push({
          value: le.value,
          sources: (le.sources ?? []).map((s) => {
            const n = s.node as HTMLElement | null;
            return n ? `${n.tagName}.${String(n.className).slice(0, 60)}` : "?";
          }),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

const clsOf = (page: Page) =>
  page.evaluate(() => {
    const w = window as ClsWindow;
    return { cls: w.__cls ?? 0, entries: w.__clsEntries ?? [] };
  });

test.describe("on-demand chunks (S8)", () => {
  test("no layout shift when on-demand chunks mount on /demo", async ({ page }) => {
    await watchLayoutShift(page);
    const jsChunks: string[] = [];
    page.on("request", (r) => {
      if (/\/assets\/.*\.js$/.test(r.url())) jsChunks.push(new URL(r.url()).pathname);
    });
    await page.goto("/demo");
    await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
    // Give every on-demand chunk time to fetch and mount (toaster, banner).
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    const { cls, entries } = await clsOf(page);
    // The lazy parts that mount (Toaster) take no space, so nothing visible may move.
    expect(cls, `layout-shift entries: ${JSON.stringify(entries)}`).toBeLessThan(0.01);
    // sanity: the on-demand chunks really did load during this test
    expect(jsChunks.some((c) => c.includes("toaster-"))).toBe(true);
    // About's chunk waits for the first click, then the dialog opens with focus inside
    expect(jsChunks.filter((c) => c.includes("about-modal-"))).toEqual([]);
    const about = page.getByRole("button", { name: "About PiDeck" });
    await about.click();
    const dialog = page.getByRole("dialog", { name: "About PiDeck" });
    await expect(dialog).toBeVisible();
    expect(jsChunks.some((c) => c.includes("about-modal-"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(about).toBeFocused();
    await page.keyboard.press("Enter"); // and again, from the keyboard
    await expect(dialog).toBeVisible();
  });

  test("focus is not stolen when on-demand chunks mount on /demo", async ({ page }) => {
    await page.goto("/demo");
    await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
    const toggle = page.getByTestId("theme-toggle");
    await toggle.focus();
    await expect(toggle).toBeFocused();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500); // let the toaster chunk mount
    await expect(toggle).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("theme-toggle");
  });

  test("first keystroke in the palette is not lost while the palette chunk loads", async ({ page }) => {
    // Slow the palette chunk down so keystrokes land before it mounts.
    await page.route("**/assets/CommandPalette-*.js", async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      return route.continue();
    });
    await page.goto("/demo");
    await expect(page.locator('[data-widget="cpu"]')).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.keyboard.type("logs", { delay: 30 });
    const input = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
    await expect(input).toBeFocused();
    // every typed character must be in the query, and no shortcut may have fired
    await expect(input).toHaveValue("logs");
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByRole("dialog", { name: "Command palette" }).getByRole("option").first()).toBeVisible();
  });

  test("header hints: the bubble's chunk waits for the first one; hover, keyboard focus and Escape work, nothing moves", async ({ page }) => {
    const chunks: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("hint-bubble-")) chunks.push(r.url());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await watchLayoutShift(page);
    await page.goto("/demo");
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await expect(refresh).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(chunks).toEqual([]);
    const before = await refresh.boundingBox();
    const clsBefore = (await clsOf(page)).cls;

    await refresh.hover();
    const bubble = page.getByRole("tooltip");
    await expect(bubble).toHaveText("Refresh metrics");
    expect(chunks).toHaveLength(1);
    const [box, after] = [await bubble.boundingBox(), await refresh.boundingBox()];
    expect(after).toEqual(before);
    expect(box!.y).toBeGreaterThanOrEqual(before!.y + before!.height); // under its button, never over it
    expect(Math.abs(box!.x + box!.width / 2 - (before!.x + before!.width / 2))).toBeLessThan(2);
    expect((await clsOf(page)).cls).toBe(clsBefore);
    await page.mouse.move(5, 500);
    await expect(bubble).toHaveCount(0);

    // keyboard: the last header button, whose bubble must stay inside the window
    await refresh.focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Logout" })).toBeFocused();
    await expect(bubble).toHaveText("Sign out");
    const right = await bubble.boundingBox();
    expect(right!.x + right!.width).toBeLessThanOrEqual(1440);
    await page.keyboard.press("Escape");
    await expect(bubble).toHaveCount(0);
  });
});
