// Shell (host sidebar + page navigation in the header + phone bars): every address from the 4.0
// plan §2.3 opens the right page, every shortcut in shortcuts.ts works,
// /h/<id>/cron and unknown tabs behave as before, the sidebar pref never flashes,
// and a geometry check at 390/768/1024/1440 finds no overflow and no obstructed
// nav links or header buttons.
import { expect, pollingOnly, test } from "./fixtures";
import { SHORTCUTS } from "@/shortcuts/shortcuts";

const ADDRESSES: [path: string, urlRe: RegExp, activeLink: string, marker?: string][] = [
  ["/dashboard", /\/dashboard$/, "Dashboard", "[data-widget]"],
  ["/hosts", /\/hosts$/, "Fleet", '[data-testid="hosts-overview"]'],
  ["/alerts", /\/alerts$/, "Alerts", '[data-testid="alerts-page"]'],
  ["/logs", /\/logs$/, "Logs"],
  ["/apps", /\/apps$/, "Apps", '[data-testid="services-card"]'],
  ["/cron", /\/cron$/, "Cron", '[data-testid="cron-filter"]'], // the cadence bar needs a crontab
  ["/settings", /\/settings$/, "Settings"],
  ["/change-password", /\/settings$/, "Settings"], // redirects to Settings (as since 2.0)
];

/** elementFromPoint hit-test: el's centre is hit by el or a descendant. */
async function hitTest(page: import("@playwright/test").Page, el: import("@playwright/test").Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(hit && (hit === node || node.contains(hit)));
  });
}

test.describe("4.0 shell", () => {
  test("every address opens the right page and marks the nav link active", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [path, urlRe, activeLink, marker] of ADDRESSES) {
      await page.goto(path);
      await expect(page, path).toHaveURL(urlRe);
      // one navigation for every page, always complete
      const nav = page.getByTestId("section-tabs");
      await expect(nav.getByRole("link"), path).toHaveText(["Dashboard", "Apps", "Logs", "Cron", "Fleet", "Alerts", "Settings"]);
      await expect(nav.locator('[aria-current="page"]'), path).toHaveCount(1);
      await expect(nav.getByRole("link", { name: activeLink, exact: true }), path).toHaveAttribute("aria-current", "page");
      // the sidebar holds hosts only, one of them selected
      await expect(page.getByTestId("sidebar").locator("nav a:not([data-host])"), path).toHaveCount(0);
      await expect(page.locator("a[data-host][data-selected]"), path).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 }), path).toHaveCount(1);
      if (marker) await expect(page.locator(marker).first(), path).toBeVisible();
    }
  });

  test("remote host addresses and their redirects", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/h/e2e-agent/dashboard");
    await expect(page).toHaveURL(/\/h\/e2e-agent\/dashboard$/);
    // the agent fixture may need a few seconds on a cold start
    await expect(page.locator('[data-widget="cpu"]')).toBeVisible({ timeout: 30_000 });
    // /h/<id> alone redirects to its dashboard
    await page.goto("/h/e2e-agent");
    await expect(page).toHaveURL(/\/h\/e2e-agent\/dashboard$/);
    // cron is hub-only: /h/<id>/cron redirects to the host dashboard (as today)
    await page.goto("/h/e2e-agent/cron");
    await expect(page).toHaveURL(/\/h\/e2e-agent\/dashboard$/);
    // unknown tab redirects to /dashboard (as today)
    await page.goto("/nope");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("every shortcut in shortcuts.ts fires", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const go: Record<string, RegExp> = {
      "go-dashboard": /\/dashboard$/,
      "go-logs": /\/logs$/,
      "go-apps": /\/apps$/,
      "go-cron": /\/cron$/,
      "go-settings": /\/settings$/,
      "go-overview": /\/hosts$/,
    };
    // every go-* id in the table lands on its page (g-sequences press two keys)
    for (const s of SHORTCUTS) {
      if (!s.id.startsWith("go-") || s.id === "go-hosts") continue; // g h opens the host list, asserted below
      await page.goto("/dashboard");
      await expect(page.locator("[data-widget]").first()).toBeVisible();
      for (const k of s.keys) await page.keyboard.press(k === "Mod" ? "Control" : k);
      await expect(page, s.id).toHaveURL(go[s.id]);
    }
    // g h opens the host list in the sidebar
    await page.goto("/dashboard");
    await expect(page.locator("[data-widget]").first()).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(page.getByTestId("host-switcher")).toBeVisible();
    // pause shows the badge, refresh keeps the page, theme flips <html>, edit toggles, palette + help open
    await page.keyboard.press("p");
    await expect(page.getByTestId("paused-badge")).toBeVisible();
    await page.keyboard.press("p");
    await expect(page.getByTestId("paused-badge")).toHaveCount(0);
    await page.keyboard.press("r");
    await expect(page).toHaveURL(/\/dashboard$/);
    const before = await page.evaluate(() => document.documentElement.className);
    await page.keyboard.press("t");
    const after = await page.evaluate(() => document.documentElement.className);
    expect(before === after).toBe(false);
    await page.keyboard.press("t");
    await page.keyboard.press("e");
    await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  });

  test("sidebar pref is applied before first paint (no flash)", async ({ page }) => {
    await page.addInitScript(() => {
      try {
        // seed only once: addInitScript also runs on the reload below
        if (!window.localStorage.getItem("pideck:prefs:v1")) {
          window.localStorage.setItem(
            "pideck:prefs:v1",
            JSON.stringify({ version: 3, layout: [], hidden: [], density: "comfortable", speed: "live", pins: [], layoutByHost: {}, sidebar: "rail" }),
          );
        }
      } catch { /* storage blocked */ }
    });
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    // at domcontentloaded, before the app bundle runs, the attribute is already set
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-sidebar"))).toBe("rail");
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page.getByTestId("sidebar-toggle")).toBeVisible();
    await page.getByTestId("sidebar-toggle").click();
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-sidebar"))).toBe("full");
    // persisted: a reload keeps the pref (and the no-flash script still applies it)
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-sidebar"))).toBe("full");
  });

  test("geometry at 390/768/1024/1440: no horizontal overflow, nav links and header More unobstructed", async ({ page }) => {
    for (const w of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      for (const path of ["/dashboard", "/hosts", "/alerts"]) {
        await page.goto(path);
        await page.waitForTimeout(600);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${path} at ${w}px horizontal overflow ${overflow}px`).toBeLessThanOrEqual(1);
        const nav = page.getByTestId("section-tabs");
        await expect(nav, `${path} at ${w}px`).toBeVisible();
        const links = nav.locator("a[aria-current], a");
        const n = Math.min(await links.count(), 8);
        for (let i = 0; i < n; i++) {
          const link = links.nth(i);
          const box = (await link.boundingBox())!;
          expect(box, `${path} at ${w}px link "${await link.textContent()}" off-viewport`).toBeTruthy();
          expect(box.x, `${path} at ${w}px link left of viewport`).toBeGreaterThanOrEqual(-1);
          expect(box.x + box.width, `${path} at ${w}px link right of viewport`).toBeLessThanOrEqual(w + 1);
          expect(await hitTest(page, link), `${path} at ${w}px link "${await link.textContent()}" obstructed`).toBe(true);
        }
        // every page is reachable on every page, at every width
        const all = w < 768 ? page.getByTestId("host-tabs").getByRole("link") : nav.getByRole("link");
        await expect(all, `${path} at ${w}px`).toHaveCount(w < 768 ? 4 : 7);
        for (const link of await all.all()) {
          const box = (await link.boundingBox())!;
          expect(box.x, `${path} at ${w}px page link left of viewport`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `${path} at ${w}px page link right of viewport`).toBeLessThanOrEqual(w);
          expect(await link.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${path} at ${w}px page link text cut off`).toBe(true);
          expect(await hitTest(page, link), `${path} at ${w}px "${await link.textContent()}" obstructed`).toBe(true);
        }
        // below xl the header collapses actions into the More button; at ≥1024 the
        // Refresh button stands in for the header action cluster
        const actionBtn = w < 1024 ? page.getByTestId("header-more-btn") : page.getByRole("button", { name: "Refresh", exact: true });
        await expect(actionBtn, `${path} at ${w}px header action`).toBeVisible();
        const mbox = (await actionBtn.boundingBox())!;
        expect(mbox.x + mbox.width, `${path} at ${w}px header action outside viewport`).toBeLessThanOrEqual(w + 1);
        expect(await hitTest(page, actionBtn), `${path} at ${w}px header action obstructed`).toBe(true);
      }
    }
  });

  test("the sidebar picks the host, the header picks the page; fleet pages remember the host", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const nav = page.getByTestId("section-tabs");
    const selected = page.locator("a[data-host][data-selected]");
    await page.goto("/apps");
    await page.locator('a[data-host="e2e-agent"]').click();
    await expect(page).toHaveURL(/\/h\/e2e-agent\/apps$/); // same page, other host
    await expect(page.getByTestId("host-header-name")).toHaveText("E2E agent");
    for (const name of ["Fleet", "Alerts", "Settings"]) {
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(selected).toHaveAttribute("data-host", "e2e-agent");
      await expect(page.locator('a[data-host][aria-current="page"]')).toHaveCount(0); // selected, not shown
    }
    await nav.getByRole("link", { name: "Logs", exact: true }).click();
    await expect(page).toHaveURL(/\/h\/e2e-agent\/logs$/); // that host's logs, not the hub's
    // the shortcut and the palette agree with the link
    await page.goto("/alerts");
    await expect(selected).toHaveAttribute("data-host", "e2e-agent");
    await page.keyboard.press("g");
    await page.keyboard.press("a");
    await expect(page).toHaveURL(/\/h\/e2e-agent\/apps$/);
    await page.goto("/hosts");
    await expect(selected).toHaveAttribute("data-host", "e2e-agent");
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("go to dashboard"); // Fleet has a Sort box too
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/h\/e2e-agent\/dashboard$/);
    // Cron is the hub's, and says so
    await nav.getByRole("link", { name: "Cron", exact: true }).click();
    await expect(page).toHaveURL(/\/cron$/);
    await expect(selected).toHaveAttribute("data-host", "local");
  });

  test("a remembered host the hub no longer has falls back to the hub", async ({ page }) => {
    await page.goto("/dashboard");
    await page.evaluate(() => sessionStorage.setItem("pideck:last-host:v1", "gone"));
    await page.goto("/hosts");
    await expect(page.locator("a[data-host][data-selected]")).toHaveAttribute("data-host", "local");
    await expect(page.getByTestId("section-tabs").getByRole("link", { name: "Logs", exact: true })).toHaveAttribute("href", "/logs");
  });

  test("Alerts shows how many alerts are open, in the sidebar and on a phone", async ({ page }) => {
    await pollingOnly(page);
    const alert = { hostId: "local", hostLabel: "hub", type: "disk", severity: "critical", message: "disk usage above 90%", startedAt: new Date().toISOString(), resolvedAt: null };
    await page.route("**/api/alerts**", (r) => r.fulfill({ json: [
      { ...alert, id: 1 }, { ...alert, id: 2, type: "temperature" },
      { ...alert, id: 3, resolvedAt: new Date().toISOString() }, { ...alert, id: 4, suppressed: true },
    ] }));
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/alerts");
      const link = page.getByTestId("section-tabs").getByRole("link", { name: "Alerts, 2 open" });
      await expect(link, `${width}px`).toBeVisible();
      await expect(link.getByTestId("alerts-badge"), `${width}px`).toHaveText("2");
      await expect(page.getByTestId("alerts-open-count")).toHaveText("2 open");
    }
  });

  test("phone shell: host pages on top, fleet pages and the Hosts sheet below", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/hosts");
    await expect(page.getByTestId("sidebar")).toHaveCount(0);
    await expect(page.getByTestId("section-tabs").getByRole("link")).toHaveText(["Fleet", "Alerts", "Settings"]);
    const hostPages = page.getByTestId("host-tabs").getByRole("link");
    await expect(hostPages).toHaveText(["Dashboard", "Apps", "Logs", "Cron"]); // on Fleet too
    await hostPages.filter({ hasText: "Cron" }).click();
    await expect(page).toHaveURL(/\/cron$/);
    // the top bar names the host and opens the same sheet as the Hosts button
    const sheet = page.getByTestId("bottom-sheet");
    await page.getByTestId("phone-host").click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape"); // focus is inside the list: Escape closes the sheet, not the list
    await expect(sheet).toHaveCount(0);
    await page.getByTestId("bottom-more-btn").click();
    await expect(sheet.locator("[data-host]").first()).toBeVisible();
    // host sheet navigates and closes
    await sheet.locator('[data-host="local"]').click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(sheet).toHaveCount(0);
  });
});
