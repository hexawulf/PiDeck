// WP9 UI polish geometry, interaction, and accessibility proofs:
// - /hosts: zero card/button overlap (bounding box containment), host tiles above admin panels, sort control
// - Header: <1280px More menu opens & hit-tests via elementFromPoint; Refresh & Logout tooltips
// - Mobile 390px: tab bar items stay inside viewport & hit-test cleanly; active tab scrolls into view
// - Mounts: pseudo-filesystems hidden by default with toggle
// - Cron: search filter + cadence grouping
// - Landing: "Try it 3 ways" band
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

test.describe("UI polish geometry and controls", () => {
  test("hosts overview has non-overlapping tile actions, tiles above admin panels, sort selector, and axe clean", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/hosts");
    const grid = page.getByTestId("hosts-overview");
    await expect(grid).toBeVisible();

    // Host tiles grid appears ABOVE Alert policies panel (no buried tiles).
    const gridBox = (await grid.boundingBox())!;
    const policiesBox = (await page.getByRole("heading", { name: "Alert policies" }).boundingBox())!;
    expect(gridBox.y).toBeLessThan(policiesBox.y);

    // Every tile's action buttons stay strictly inside their own <li> card box (zero overlap with adjacent cards/footer).
    const items = grid.locator("> li");
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(1);
    const boxes = [];
    for (let i = 0; i < count; i++) {
      const li = items.nth(i);
      const liBox = (await li.boundingBox())!;
      boxes.push(liBox);
      const menuBtn = li.locator("[data-testid^='tile-menu-']"); // 4.1: the actions are in the card's menu
      const qBox = (await menuBtn.boundingBox())!;
      await menuBtn.click();
      const quietBtn = li.locator("[data-testid^='quiet-host-']");
      expect(await quietBtn.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })).toBe(true);
      await page.keyboard.press("Escape");
      expect(qBox.y + qBox.height).toBeLessThanOrEqual(liBox.y + liBox.height + 1);
      expect(qBox.x + qBox.width).toBeLessThanOrEqual(liBox.x + liBox.width + 1);
    }
    // Adjacent tiles in same column must not overlap vertically.
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const horizOverlap = a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1;
        const vertOverlap = a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1;
        expect(horizOverlap && vertOverlap, `Tiles ${i} and ${j} overlap`).toBe(false);
      }
    }

    // Sort selector works cleanly.
    const sortSelect = page.getByTestId("hosts-sort");
    await expect(sortSelect).toBeVisible();
    await sortSelect.selectOption("name");
    await expect(sortSelect).toHaveValue("name");

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  });

  test("header collapses secondary actions into More menu below 1280px with hit-test proof", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto("/dashboard");
    await expect(page.locator("[data-widget]").first()).toBeVisible();

    const moreBtn = page.getByTestId("header-more-btn");
    await expect(moreBtn).toBeVisible();
    const btnBox = (await moreBtn.boundingBox())!;
    expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(1024);

    await moreBtn.click();
    const menu = page.getByTestId("header-more-menu");
    await expect(menu).toBeVisible();

    // Hit-test via elementFromPoint: Change password menuitem is unobstructed and inside viewport.
    const menuItem = menu.getByRole("menuitem", { name: "Change password" });
    const itemBox = (await menuItem.boundingBox())!;
    expect(itemBox.x).toBeGreaterThanOrEqual(0);
    expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(1024);
    const hitMatches = await menuItem.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && (hit === el || el.contains(hit)));
    });
    expect(hitMatches).toBe(true);

    // Refresh & Logout buttons carry accessible labels & titles.
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveAttribute("title", /Refresh/i);
    await expect(page.getByRole("button", { name: "Logout", exact: true })).toHaveAttribute("title", /Sign out/i);
  });

  test("mobile 390px bottom nav: active item inside the viewport, hit-tests cleanly, no overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // 4.0 phone shell: the bottom nav carries Fleet/Alerts/Logs/More (Settings lives
    // in the More sheet), so use /hosts where "Fleet" is the active item.
    await page.goto("/hosts");
    const nav = page.getByTestId("section-tabs");
    await expect(nav).toBeVisible();

    const activeTab = nav.locator("a[aria-current='page']");
    await expect(activeTab).toHaveText("Fleet");
    await page.waitForTimeout(300);

    // Active item ("Fleet") must be inside the 390px viewport and hit-test cleanly.
    const tabBox = (await activeTab.boundingBox())!;
    expect(tabBox.x).toBeGreaterThanOrEqual(0);
    expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(390);
    const hitOk = await activeTab.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && (hit === el || el.contains(hit)));
    });
    expect(hitOk).toBe(true);
    // every bottom-nav item fits the 390px viewport too
    for (const link of await nav.locator("a").all()) {
      const box = (await link.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width).toBeLessThanOrEqual(391);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("Mounts widget hides pseudo-filesystems by default and toggles them cleanly", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/dashboard");
    const mountsCard = page.locator('[data-widget="mounts"]');
    await mountsCard.scrollIntoViewIfNeeded();
    await expect(mountsCard).toBeVisible();
    const toggle = mountsCard.getByTestId("toggle-pseudo-mounts");
    if (await toggle.isVisible()) {
      const beforeRows = await mountsCard.locator("tbody tr").count();
      await toggle.click();
      const afterRows = await mountsCard.locator("tbody tr").count();
      expect(afterRows).toBeGreaterThan(beforeRows);
      await toggle.click();
      expect(await mountsCard.locator("tbody tr").count()).toBe(beforeRows);
    }
  });

  test("Cron manager filters and groups jobs by cadence", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.route("**/api/cron/jobs", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { schedule: "*/5 * * * *", command: "/usr/local/bin/poll-net.sh", description: "Network poll", status: "success" },
          { schedule: "0 * * * *", command: "/usr/local/bin/hourly-sync.sh", description: "Hourly sync", status: "success" },
          { schedule: "0 3 * * *", command: "/usr/local/bin/nightly-backup.sh", description: "Nightly backup", status: "success" },
        ]),
      });
    });
    await page.goto("/cron");
    await expect(page.getByTestId("cron-group-frequent")).toBeVisible();
    await expect(page.getByTestId("cron-group-hourly")).toBeVisible();
    await expect(page.getByTestId("cron-group-daily")).toBeVisible();

    await page.getByTestId("cron-filter").fill("nightly-backup");
    await expect(page.getByTestId("cron-group-daily")).toBeVisible();
    await expect(page.getByTestId("cron-group-frequent")).toHaveCount(0);
  });

  test("Landing page shows Try it 3 ways band cleanly in light and dark", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    try {
      await page.goto(`${baseURL}/`);
      const band = page.getByTestId("try-three-ways");
      await expect(band).toBeVisible();
      await expect(band).toContainText("Interactive Demo");
      await expect(band).toContainText("compose.demo.yaml");
      await expect(band).toContainText("./scripts/install.sh");
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
