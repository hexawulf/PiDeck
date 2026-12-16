// 4.0 states (G5): sized loading skeletons (CLS measured when data arrives),
// empty state with a next step, error card with retry, "Updated N s ago" in the
// header, and calmer toasts that sit above the bottom nav on phones.
import { expect, pollingOnly, test } from "./fixtures";

test.describe("4.0 states", () => {
  test("header shows live state and data age", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard");
    await expect(page.getByTestId("header-live-state")).toHaveText("System Online");
    await expect(page.getByTestId("header-data-age")).toContainText(/^Updated .* ago$/);
  });

  test("empty logs pane names the next step", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/logs");
    await expect(page.getByTestId("logs-empty")).toContainText("Next step");
  });

  test("phone 390: alert toast sits above the bottom nav and never covers the header", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/alerts**", (route) =>
      route.fulfill({
        json: [{ id: 9001, hostId: "local", hostLabel: "hub", type: "disk", severity: "critical", message: "hub: disk usage above 90% (93.9%)", startedAt: new Date().toISOString(), resolvedAt: null }],
      }),
    );
    await page.goto("/dashboard");
    const toast = page.getByTestId("toast").last();
    await expect(toast).toBeVisible({ timeout: 15_000 });
    const box = (await toast.boundingBox())!;
    // in the lower half of the phone viewport, above the bottom nav
    expect(box.y).toBeGreaterThan(844 / 2);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    // the bottom-nav More button is still clickable (not covered)
    const more = page.getByTestId("bottom-more-btn");
    const hit = await more.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hitEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hitEl && (hitEl === el || el.contains(hitEl)));
    });
    expect(hit).toBe(true);
  });

  test("CLS when widget data arrives (skeleton → data) is below 0.01 at 1440", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // delay the widget APIs so the skeleton is on screen first
    for (const p of ["/api/system/info", "/api/metrics", "/api/docker", "/api/processes"]) {
      await page.route(`**${p}**`, async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
    }
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-widget]").first()).toBeVisible();
    // start measuring only AFTER first paint, so page-mount shifts are excluded:
    // what remains is exactly the skeleton → data swap
    await page.evaluate(() => {
      const w = window as unknown as { __cls?: number; __src?: string[] };
      w.__cls = 0;
      w.__src = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const le = e as PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node }[] };
          if (!le.hadRecentInput) {
            w.__cls = (w.__cls ?? 0) + le.value;
            for (const src of le.sources ?? []) {
              const n = src.node as HTMLElement | null;
              if (n) w.__src!.push(`${n.tagName}.${String(n.className).slice(0, 70)} val=${le.value.toFixed(4)}`);
            }
          }
        }
      }).observe({ type: "layout-shift" });
    });
    // wait until the delayed data actually arrived (skeleton swapped for content)
    await expect(page.getByTestId("widget-skeleton")).toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    const { cls, src } = await page.evaluate(() => ({ cls: (window as unknown as { __cls: number }).__cls ?? 0, src: (window as unknown as { __src: string[] }).__src ?? [] }));
    console.log(`CLS skeleton→data (1440, grid mode): ${cls}\nsources:\n${src.join("\n")}`);
    expect(cls).toBeLessThan(0.01);
  });

  test("styleguide shows the states section (skeleton, empty+next step, error+retry, age, toast)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/demo/styleguide");
    const states = page.getByTestId("sg-states");
    await expect(states).toBeVisible();
    await expect(page.getByTestId("widget-skeleton")).toBeVisible();
    await expect(page.getByTestId("sg-state-empty")).toContainText("Pick a log");
    await expect(states.getByRole("alert")).toContainText("Widget failed");
    await expect(states.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByTestId("sg-state-age")).toContainText("Updated");
    await expect(page.getByTestId("sg-state-toast")).toContainText("System Alert");
  });
});
