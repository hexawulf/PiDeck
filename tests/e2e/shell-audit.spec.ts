// 4.0 shell behaviour that a screenshot or axe does not show: who owns Escape,
// where `g h` puts the focus, what stays on screen, and what is claimed while
// data is missing or old.
import { expect, pollingOnly, test } from "./fixtures";

const hostToggle = /switch host/i;

test.describe("4.0 shell behaviour", () => {
  test("Escape in the palette leaves the host list open", async ({ page }) => {
    await page.goto("/dashboard");
    const toggle = page.getByTestId("host-switcher").getByRole("button", { name: hostToggle });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).not.toBeFocused();
  });

  test("g h focuses the current host, arrows move, also on a phone", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.locator('a[data-host="e2e-agent"]')).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(page.locator('a[data-host="local"]')).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator('a[data-host="local"]')).not.toBeFocused();
    await expect(page.locator("a[data-host]:focus")).toHaveCount(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");
    await expect(page.getByTestId("bottom-more-btn")).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(page.getByTestId("bottom-sheet")).toBeVisible();
    await expect(page.locator('a[data-host="local"]')).toBeFocused();
  });

  test("the sidebar and its toggle stay in view on a long page", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard");
    await expect(page.locator("[data-widget]").first()).toBeVisible();
    await expect(page.getByTestId("sidebar-toggle")).toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, 1000));
    await expect(page.getByTestId("sidebar-toggle")).toBeInViewport();
    await expect(page.getByTestId("section-tabs").getByRole("link", { name: "Dashboard" })).toBeInViewport();
    await expect(page.locator("a[data-host][data-selected]")).toBeInViewport(); // and which host it is
  });

  test("the demo banner does not push the sidebar toggle out of view", async ({ page }) => {
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/demo");
      await expect(page.getByTestId("sidebar-toggle")).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 768, height: 900 }); // fixed rail: no toggle
    await expect(page.getByTestId("sidebar-toggle")).toBeHidden();
  });

  test("on Fleet, Alerts and Settings no host is marked as the current page", async ({ page }) => {
    for (const path of ["/hosts", "/alerts", "/settings"]) {
      await page.goto(path);
      await expect(page.locator('a[data-host="local"]')).toBeVisible();
      await expect(page.locator('a[data-host][aria-current="page"]')).toHaveCount(0);
    }
  });

  test("no host is called offline or healthy before the overview answers", async ({ page }) => {
    await pollingOnly(page);
    await page.route("**/api/overview", () => {}); // never answers
    await page.goto("/dashboard");
    await expect(page.locator('a[data-host="local"]')).toBeVisible();
    await expect(page.locator("a[data-host] [data-state]")).toHaveCount(0);
    await expect(page.getByTestId("host-header").locator("[data-state]")).toHaveCount(0);
  });

  test("the data age keeps counting while paused", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByTestId("header-data-age")).toBeVisible();
    await page.locator("body").press("p");
    await expect(page.getByTestId("paused-badge")).toBeVisible();
    await expect(page.getByTestId("header-data-age")).toHaveText(/^Updated ([6-9]|1\d) s ago$/, { timeout: 12_000 });
  });

  test("a quiet window on the hub names the hub, not all hosts", async ({ page }) => {
    const now = Date.now();
    const at = (ms: number) => new Date(now + ms).toISOString();
    await page.route("**/api/quiet-windows", (r) => r.fulfill({ json: [
      { id: 1, hostId: "local", startsAt: at(-60_000), endsAt: at(3_600_000) },
      { id: 2, hostId: null, startsAt: at(-60_000), endsAt: at(3_600_000) },
    ] }));
    await page.goto("/alerts");
    const rows = page.getByTestId("quiet-windows").getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).not.toContainText("all hosts");
    await expect(rows.nth(1)).toContainText("all hosts");
  });

  test("unknown multi-segment addresses are 404, a trailing slash is not", async ({ page }) => {
    await page.goto("/foo/bar");
    await expect(page.getByText(/not found/i).first()).toBeVisible();
    await page.goto("/hosts/");
    await expect(page.getByRole("heading", { level: 1, name: "Fleet" })).toBeVisible();
  });

  test("host names, mount names and KPI sparklines stay readable next to the full sidebar", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto("/demo/hosts"); // synthetic fleet: badges and alerts next to the names
    const names = page.getByTestId("hosts-overview").getByRole("heading", { level: 2 });
    await expect(names).toHaveCount(4);
    expect(await names.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
    await page.goto("/demo/dashboard");
    const mount = page.locator('[data-widget="filesystems"] td').first();
    await expect(mount).toBeVisible();
    expect(await mount.evaluate((e) => e.clientWidth)).toBeGreaterThan(60);
    const spark = page.locator('[data-widget] [data-testid="sparkline"]');
    await expect(spark.first()).toBeVisible();
    expect(await spark.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().right > e.closest("[data-widget]")!.getBoundingClientRect().right).length)).toBe(0);
  });

  test("the top bar and the page navigation stay on one line each", async ({ page }) => {
    for (const path of ["/dashboard", "/h/e2e-agent/dashboard"]) {
      for (const width of [768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        const links = page.getByTestId("topbar").getByTestId("section-tabs").getByRole("link");
        await expect(links).toHaveCount(7);
        await expect(page.getByTestId("topbar").getByTestId("palette-button")).toBeVisible();
        await page.waitForTimeout(500);
        const tops = await links.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
        expect(new Set(tops).size, `${path} at ${width}px`).toBe(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `overflow ${path} ${width}`).toBe(true);
      }
    }
  });
});
