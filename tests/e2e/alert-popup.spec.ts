// The alert pop-up (4.1): one at a time, and never over a button.
import { expect, test, type Page } from "@playwright/test";
import { pollingOnly } from "./fixtures";

type Demo = { id: number; hostId: string; hostLabel: string; type: string; severity: string; message: string; startedAt: string; resolvedAt: null };
const alert = (id: number, severity = "warning"): Demo => ({ id, hostId: "local", hostLabel: `host-${id}`, type: "disk", severity, message: "Disk usage above 90% (93.9%)", startedAt: new Date().toISOString(), resolvedAt: null });
const CONTROLS = "button, input, select, textarea, summary, [role=button]";

/** Controls that the pop-up covers right now, and where it is. */
const look = (page: Page) => page.evaluate((controls) => {
  const all = document.querySelectorAll<HTMLElement>('[data-testid="toast"]');
  const toast = all[0];
  if (!toast) return null;
  const t = toast.getBoundingClientRect();
  const over = Array.from(document.querySelectorAll(controls))
    .filter((el) => !toast.contains(el))
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.left < t.right && t.left < r.right && r.top < t.bottom && t.top < r.bottom; })
    .map((el) => el.outerHTML.slice(0, 120));
  const nav = Array.from(document.querySelectorAll('[data-testid="section-tabs"]')).map((n) => n.getBoundingClientRect()).find((r) => r.height > 0 && r.bottom >= innerHeight - 1);
  return { count: all.length, visible: getComputedStyle(toast).visibility === "visible", over, box: { left: t.left, right: t.right, top: t.top, bottom: t.bottom }, navTop: nav?.top ?? innerHeight, width: document.documentElement.clientWidth };
}, CONTROLS);

for (const width of [390, 1440]) for (const colorScheme of ["dark", "light"] as const) {
  test(`one pop-up, no button under it, at ${width} px (${colorScheme})`, async ({ page }) => {
    test.slow();
    await pollingOnly(page);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 844 });
    await page.route((url) => url.pathname === "/api/alerts", (route) => route.fulfill({ json: [alert(1), alert(2, "critical"), alert(3), alert(4), alert(5)] }));
    for (const path of ["/dashboard", "/logs", "/apps", "/cron", "/hosts", "/alerts", "/audit", "/settings"]) {
      await page.goto(path);
      const toast = page.getByTestId("toast");
      await expect(toast).toHaveCount(1, { timeout: 15_000 });
      await expect(toast).toContainText("5 alerts (1 critical)");
      await expect(toast).toContainText("host-2: disk usage");
      await expect(toast).toContainText("and 2 more");
      const check = async (where: string) => {
        await page.waitForTimeout(600); // it slides in, and moves when the page does
        const seen = (await look(page))!;
        expect(seen, where).not.toBeNull();
        if (seen.visible) expect(seen.over, where).toEqual([]);
        expect(seen.box.left, where).toBeGreaterThanOrEqual(0);
        expect(seen.box.right, where).toBeLessThanOrEqual(seen.width);
        expect(seen.box.bottom, where).toBeLessThanOrEqual(seen.navTop);
        return seen.visible;
      };
      const visible = [await check(path)];
      for (const y of [300, 700]) {
        await page.evaluate((to) => window.scrollTo(0, to), y);
        visible.push(await check(`${path} at ${y}`));
      }
      expect(visible, `${path}: seen somewhere`).toContain(true);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/popup${path.replace("/", "-")}-${width}-${colorScheme}.png` });
    }
  });
}

test("finding a place is no layout shift", async ({ page }) => {
  await pollingOnly(page);
  await page.addInitScript(() => {
    const moved: string[] = [];
    Object.assign(window, { moved });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) for (const s of (e as PerformanceEntry & { sources?: { node?: Node }[] }).sources ?? []) {
        const el = s.node instanceof Element ? s.node : s.node?.parentElement;
        if (el && (el.closest("ol:has([data-testid=toast])") || el.querySelector(":scope > [data-testid=toast]"))) moved.push(el.outerHTML.slice(0, 100));
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.route((url) => url.pathname === "/api/alerts", (route) => route.fulfill({ json: [alert(1), alert(2)] }));
  await page.setViewportSize({ width: 1440, height: 844 });
  await page.goto("/dashboard");
  await expect(page.getByTestId("toast")).toBeVisible({ timeout: 15_000 });
  const places = new Set<number>();
  for (const y of [0, 250, 500, 750, 1000]) {
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await page.waitForTimeout(500);
    places.add((await look(page))!.box.top);
  }
  expect(places.size).toBeGreaterThan(1); // it did move
  expect(await page.evaluate(() => (window as unknown as { moved: string[] }).moved)).toEqual([]);
});

test("a critical alert is read out at once, a warning when the reader is idle", async ({ page }) => {
  await pollingOnly(page);
  let list = [alert(1, "critical"), alert(2)];
  await page.route((url) => url.pathname === "/api/alerts", (route) => route.fulfill({ json: list }));
  // The announcement is in the page for a second only: note every one.
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => {
      for (const el of Array.from(document.querySelectorAll("[aria-live]"))) {
        const text = `${el.getAttribute("aria-live")}: ${el.textContent}`;
        if (el.textContent && !said.includes(text)) said.push(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto("/dashboard");
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said.join("\n"));
  await expect.poll(said, { timeout: 15_000 }).toMatch(/assertive: .*2 alerts \(1 critical\).*host-1: disk usage/s);
  await expect(page.getByTestId("toast")).toHaveCount(0, { timeout: 15_000 });
  list = [...list, alert(4)];
  await expect.poll(said, { timeout: 15_000 }).toMatch(/polite: .*host-4: disk usage/s);
});
