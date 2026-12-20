// Dashboard layout (P2: D1–D3, E4, E16). SAFETY: only layout controls are
// clicked (edit toggle, drag handles, move/hide buttons, checkboxes, reset);
// ./fixtures aborts any destructive request.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, pollingOnly, test } from "./fixtures";

const KEY = "pideck:prefs:v1";

/** Seed prefs once per tab (addInitScript also runs on reload, which must see what the app saved). */
async function seedPrefs(page: Page, value: string) {
  await page.addInitScript(([key, v]) => {
    if (sessionStorage.getItem("__seeded")) return;
    localStorage.setItem(key, v);
    sessionStorage.setItem("__seeded", "1");
  }, [KEY, value] as const);
}

/** Card ids in visual reading order (top, then left) — order, not pixels. */
async function cardOrder(page: Page): Promise<string[]> {
  return page.locator("[data-widget]").evaluateAll((els) =>
    els
      .map((e) => ({ id: (e as HTMLElement).dataset.widget!, r: e.getBoundingClientRect() }))
      .sort((a, b) => Math.round(a.r.top) - Math.round(b.r.top) || a.r.left - b.r.left)
      .map((c) => c.id),
  );
}

/**
 * Wait until no card moves any more: unavailable hardware cards hide after their
 * first poll and the grid animates the reflow, so a read right after load can
 * catch a card mid-way.
 */
async function settle(page: Page) {
  const snapshot = () =>
    page.locator("[data-widget]").evaluateAll((els) =>
      JSON.stringify(els.map((e) => {
        const r = e.getBoundingClientRect();
        return [(e as HTMLElement).dataset.widget, Math.round(r.top), Math.round(r.left), Math.round(r.width)];
      })),
    );
  let prev = "";
  await expect.poll(async () => {
    const cur = await snapshot();
    const same = cur === prev;
    prev = cur;
    return same;
  }, { intervals: [400], timeout: 15_000 }).toBe(true);
}

const savedPrefs = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEY);
const editToggle = (page: Page) => page.getByRole("button", { name: /^(Edit layout|Done)$/ });

/**
 * Hosts without these sensors (CI runners, most VPSes) answer "unavailable" and
 * the dashboard auto-hides the cards after their first poll. Answer that way here
 * too, so the layout tests see the same dashboard on every machine.
 */
const HARDWARE = /\/api\/metrics\/(power-status|nvme|thermal-zones)$/;
test.beforeEach(async ({ page }) => {
  await pollingOnly(page);
  await page.route((url) => HARDWARE.test(url.pathname), (route) =>
    route.fulfill({ json: { available: false, reason: "not-supported", message: "Not available on this host" } }),
  );
});

// ── row geometry (prefs/layout-rows.ts) ───────────────────────────────────
type Box = { id: string; left: number; right: number; top: number; bottom: number };

/** Every card's box, grouped into visual rows (cards that share a top edge). */
async function gridRows(page: Page): Promise<{ grid: Box; cards: Box[]; rows: Box[][]; wrappers: number; gap: number }> {
  const read = await page.getByTestId("dashboard-grid").evaluate((grid) => {
    const box = (id: string, el: Element) => {
      const r = el.getBoundingClientRect();
      return { id, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    return {
      grid: box("grid", grid),
      cards: [...grid.querySelectorAll<HTMLElement>("[data-widget]")].map((e) => box(e.dataset.widget!, e)),
      wrappers: grid.querySelectorAll(".react-grid-item").length,
      gap: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--pi-gap")) * 16,
    };
  });
  const rows: Box[][] = [];
  for (const c of [...read.cards].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].top - c.top) <= 1) row.push(c);
    else rows.push([c]);
  }
  for (const r of rows) r.sort((a, b) => a.left - b.left);
  return { ...read, rows };
}

/** No hole, no ragged edge, no overlap, one gap everywhere. Returns the rows as card ids. */
async function expectPackedRows(page: Page, label: string): Promise<string[][]> {
  const { grid, cards, rows, wrappers, gap } = await gridRows(page);
  const near = (a: number, b: number, what: string) =>
    expect(Math.abs(a - b), `${label}: ${what} (${a.toFixed(1)} vs ${b.toFixed(1)})`).toBeLessThanOrEqual(1.5);
  expect(wrappers, `${label}: one grid wrapper per card, no ghost cells`).toBe(cards.length);
  rows.forEach((row, i) => {
    const ids = row.map((c) => c.id).join(", ");
    near(row[0].left, grid.left, `row [${ids}] starts at the left edge`);
    near(row.at(-1)!.right, grid.right, `row [${ids}] fills the width`);
    for (const c of row) near(c.bottom, row[0].bottom, `row [${ids}]: ${c.id} shares the bottom edge`);
    for (let k = 1; k < row.length; k++) near(row[k].left - row[k - 1].right, gap, `row [${ids}]: gap before ${row[k].id}`);
    if (i > 0) near(row[0].top - rows[i - 1][0].bottom, gap, `gap above row [${ids}]`);
  });
  for (const [i, a] of cards.entries())
    for (const b of cards.slice(i + 1))
      expect(a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1, `${label}: ${a.id} overlaps ${b.id}`).toBe(false);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label}: no horizontal page scroll`).toBeLessThanOrEqual(0);
  return rows.map((r) => r.map((c) => c.id));
}

/** A Synology-like NAS: no Pi power, NVMe or thermal sensors, and many Btrfs/Docker mounts. */
const BTRFS = "rw,nodev,relatime,ssd,synoacl,space_cache=v2,auto_reclaim_space,metadata_ratio=50,block_group_cache_tree,syno_allocator,subvolid=1821";
const NAS_MOUNTS = Array.from({ length: 40 }, (_, i) => ({
  mountpoint: i === 0 ? "/" : `/volume1/@docker/btrfs/subvolumes/${String(i).padStart(2, "0")}c7be22fba841aa69f3d1f3b24f4e1d62a`,
  device: i === 0 ? "/dev/md0" : `/dev/mapper/cachedev_0[/@syno/@docker/btrfs/subvolumes/${i}]`,
  fstype: i === 0 ? "ext4" : "btrfs",
  options: BTRFS,
}));
const NAS_FILESYSTEMS = Array.from({ length: 30 }, (_, i) => ({
  device: `/dev/mapper/cachedev_${i}`, mount: `/volume${i + 1}/@docker/containers`, size: 11_000_000, used: 7_200_000, avail: 3_800_000, pcent: 66,
}));
async function stubNas(page: Page) {
  const answer = (re: RegExp, json: unknown) => page.route((url) => re.test(url.pathname), (route) => route.fulfill({ json }));
  await answer(/\/metrics\/(power-status|nvme|thermal-zones)$/, { available: false, reason: "not-supported", message: "Not available on DSM." });
  await answer(/\/metrics\/mounts$/, NAS_MOUNTS);
  await answer(/\/metrics\/filesystems$/, NAS_FILESYSTEMS);
}

async function openDashboard(page: Page) {
  await page.goto("/dashboard");
  await expect(page.getByTestId("dashboard-grid")).toBeVisible();
  await expect(page.locator("[data-widget]").first()).toBeVisible();
  await settle(page);
}

test.describe("desktop grid", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("default order follows the registry, locked by default", async ({ page }) => {
    await openDashboard(page);
    expect((await cardOrder(page)).slice(0, 4)).toEqual(["cpu", "memory", "temperature", "network"]);
    await expect(page.locator(".react-resizable-handle")).toHaveCount(0);
    await expect(page.locator(".pi-drag-handle")).toHaveCount(0);
  });

  test("seeded layout is applied and persists across reload", async ({ page }) => {
    await seedPrefs(page, JSON.stringify({
      version: 1,
      layout: [{ i: "firewall", x: 0, y: 0, w: 4, h: 8 }, { i: "cpu", x: 4, y: 0, w: 3, h: 4 }],
      hidden: ["nvme"],
    }));
    await openDashboard(page);
    const order = await cardOrder(page);
    expect(order.slice(0, 2)).toEqual(["firewall", "cpu"]);
    expect(order).not.toContain("nvme");
    await page.reload();
    await expect(page.locator("[data-widget]").first()).toBeVisible();
    await settle(page);
    expect((await cardOrder(page)).slice(0, 2)).toEqual(["firewall", "cpu"]);
  });

  test("real mouse drag by the handle reorders and persists", async ({ page }) => {
    await openDashboard(page);
    await editToggle(page).click();
    const handle = page.getByTestId("drag-cpu");
    const target = page.locator('[data-widget="temperature"]');
    const h = (await handle.boundingBox())!;
    const t = (await target.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width * 0.75, t.y + 20, { steps: 20 });
    await page.mouse.move(t.x + t.width * 0.8, t.y + 24, { steps: 5 });
    await page.mouse.up();

    await expect.poll(async () => (await cardOrder(page)).indexOf("cpu")).toBeGreaterThan(0);
    await editToggle(page).click(); // Done: unavailable cards hide again, as after the reload below
    await settle(page);
    const after = await cardOrder(page);
    expect(after.indexOf("cpu")).toBeGreaterThan(after.indexOf("memory"));
    const saved = await savedPrefs(page);
    expect(saved.layout.find((l: { i: string }) => l.i === "cpu").x).toBeGreaterThan(0);

    await page.reload();
    await expect(page.locator("[data-widget]").first()).toBeVisible();
    await settle(page);
    expect((await cardOrder(page)).slice(0, 4)).toEqual(after.slice(0, 4));
  });

  test("keyboard: Move down/up keeps focus on the pressed button", async ({ page }) => {
    await openDashboard(page);
    await editToggle(page).click();
    const down = page.getByRole("button", { name: "Move CPU Usage down" });
    await down.focus();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await cardOrder(page)).slice(0, 2)).toEqual(["memory", "cpu"]);
    await expect(down).toBeFocused();
    await page.keyboard.press("Tab"); // → Hide
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab"); // → Move up
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await cardOrder(page)).slice(0, 2)).toEqual(["cpu", "memory"]);
  });

  test("Esc and Done leave Edit mode", async ({ page }) => {
    await openDashboard(page);
    await editToggle(page).click();
    await expect(page.locator(".pi-drag-handle").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".pi-drag-handle")).toHaveCount(0);
    await expect(editToggle(page)).toHaveText("Edit layout");
    await editToggle(page).click();
    await expect(page.locator(".react-resizable-handle").first()).toBeAttached();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.locator(".react-resizable-handle")).toHaveCount(0);
  });

  test("Reset layout restores the default order and shows hidden cards", async ({ page }) => {
    await seedPrefs(page, JSON.stringify({ version: 1, layout: [{ i: "mounts", x: 0, y: 0, w: 6, h: 8 }], hidden: ["cpu"] }));
    await openDashboard(page);
    expect((await cardOrder(page))[0]).toBe("mounts");
    await editToggle(page).click();
    await page.getByRole("button", { name: "Reset layout" }).click();
    await expect.poll(async () => (await cardOrder(page)).slice(0, 4)).toEqual(["cpu", "memory", "temperature", "network"]);
    expect((await savedPrefs(page)).hidden).toEqual([]);
  });

  test("hidden widget stops polling; shown again it polls again", async ({ page }) => {
    test.slow();
    await openDashboard(page);
    await editToggle(page).click();
    await page.getByRole("button", { name: "Hide CPU Frequency" }).click();
    await expect(page.locator('[data-widget="cpu-freq"]')).toHaveCount(0);

    const hits: number[] = [];
    page.on("request", (r) => { if (new URL(r.url()).pathname === "/api/metrics/cpu-freq") hits.push(Date.now()); });
    await page.waitForTimeout(15_000); // base interval 5s → would be ~3 requests
    expect(hits).toEqual([]);

    await page.getByRole("checkbox", { name: "CPU Frequency" }).check();
    await expect(page.locator('[data-widget="cpu-freq"]')).toBeVisible();
    await expect.poll(() => hits.length, { timeout: 12_000 }).toBeGreaterThanOrEqual(2); // mount fetch + a poll
    expect((await savedPrefs(page)).hidden).toEqual([]);
  });

  test("corrupt localStorage → dashboard renders, toast, .bad backup", async ({ page }) => {
    await seedPrefs(page, "{definitely not json");
    await openDashboard(page);
    await expect(page.getByText("Saved layout was invalid – reset to default", { exact: true })).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(`${k}.bad`), KEY)).toBe("{definitely not json");
    expect((await cardOrder(page))[0]).toBe("cpu");
  });

  for (const theme of ["light", "dark"] as const) {
    test(`axe: no serious findings in view and edit mode (${theme})`, async ({ page }) => {
      test.slow();
      await page.addInitScript((t) => localStorage.setItem("pideck-ui-theme", t), theme);
      await openDashboard(page);
      await page.waitForLoadState("networkidle");
      const serious = async () =>
        (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target}`));
      expect(await serious()).toEqual([]);
      await editToggle(page).click();
      await expect(page.locator(".pi-drag-handle").first()).toBeVisible();
      // Not fullPage: that resizes the viewport, which briefly drops below md and ends Edit mode.
      await page.screenshot({ path: `test-results/screens/${theme}-dashboard-edit.png` });
      expect(await serious()).toEqual([]);
    });
  }
});

test.describe("row packing: no holes on any host", () => {
  const HARDWARE_IDS = ["nvme", "thermal-zones", "power-status"];

  for (const [name, path] of [["hub", "/dashboard"], ["remote NAS", "/h/e2e-agent/dashboard"]] as const) {
    for (const width of [1280, 1440, 1920]) {
      test(`${name} without Pi hardware at ${width}px: full rows, one gap, full-width storage tables`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await stubNas(page);
        await page.goto(path);
        await expect(page.getByTestId("unavailable-widgets-note")).toContainText("3 widgets hidden");
        await settle(page);
        const rows = await expectPackedRows(page, `${name} ${width}`);
        for (const id of HARDWARE_IDS) expect(rows.flat()).not.toContain(id);
        expect(rows).toContainEqual(["filesystems"]);
        expect(rows).toContainEqual(["mounts"]);
        await page.screenshot({ path: `test-results/screens/packed-${name.replace(" ", "-")}-${width}.png`, fullPage: true });
      });
    }
  }

  test("compact density keeps the same rows with its own gap", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubNas(page);
    await seedPrefs(page, JSON.stringify({ version: 3, density: "compact" }));
    await page.goto("/h/e2e-agent/dashboard");
    await expect(page.getByTestId("unavailable-widgets-note")).toBeVisible();
    await settle(page);
    await expectPackedRows(page, "compact");
  });

  test("tablet width (768px): full rows, no page overflow", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await stubNas(page);
    await openDashboard(page);
    await expectPackedRows(page, "tablet");
  });

  test("a layout saved with half-width storage cards and hidden widgets is packed too", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubNas(page);
    // As 4.0 saved it: half-width tables next to thirds, a staggered column, three cards hidden.
    await seedPrefs(page, JSON.stringify({
      version: 3,
      layout: [
        { i: "net-bandwidth", x: 0, y: 0, w: 6, h: 8 }, { i: "ram", x: 6, y: 0, w: 4, h: 5 },
        { i: "mounts", x: 6, y: 5, w: 6, h: 8 }, { i: "swap", x: 0, y: 8, w: 4, h: 5 },
        { i: "filesystems", x: 0, y: 13, w: 6, h: 8 }, { i: "cpu-freq", x: 6, y: 13, w: 3, h: 4 },
      ],
      hidden: ["cpu", "quick-actions", "firewall"],
    }));
    await openDashboard(page);
    const rows = await expectPackedRows(page, "4.0 layout");
    expect(rows).toContainEqual(["mounts"]);
    expect(rows).toContainEqual(["filesystems"]);
    expect(rows.flat()).not.toContain("firewall");
  });

  test("Edit mode: rows stay packed while dragging, after a drop that changes nothing, and after a resize", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubNas(page);
    await openDashboard(page);
    await editToggle(page).click();
    await settle(page);
    const before = await expectPackedRows(page, "edit");
    expect(before).toContainEqual(["ram", "swap", "quick-actions"]);

    // Dropped a few pixels from where it was: same order, back in its slot.
    const grip = async (id: string) => {
      await page.getByTestId(`drag-${id}`).scrollIntoViewIfNeeded();
      const b = (await page.getByTestId(`drag-${id}`).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    let g = await grip("ram");
    await page.mouse.move(g.x, g.y);
    await page.mouse.down();
    await page.mouse.move(g.x + 60, g.y + 45, { steps: 8 });
    await page.mouse.up();
    await settle(page);
    expect(await expectPackedRows(page, "unchanged drop")).toEqual(before);
    expect(await savedPrefs(page)).toBeNull();

    // Over its neighbour: the others already make room before the drop.
    g = await grip("ram");
    const swap = (await page.locator('[data-widget="swap"]').boundingBox())!;
    await page.mouse.move(g.x, g.y);
    await page.mouse.down();
    await page.mouse.move(g.x + swap.width, g.y + 5, { steps: 15 });
    await expect.poll(async () => Math.round((await page.locator('[data-widget="swap"]').boundingBox())!.x)).toBeLessThan(Math.round(swap.x));
    await page.mouse.up();
    await settle(page);
    expect(await expectPackedRows(page, "drop")).toContainEqual(["swap", "ram", "quick-actions"]);

    // Resize: the rest of the row gives way, and the size survives a reload.
    const card = page.locator('[data-grid-item="swap"]');
    const was = (await card.boundingBox())!;
    const handle = (await card.locator(".react-resizable-handle").boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + was.width * 0.5, handle.y + handle.height / 2, { steps: 12 });
    await page.mouse.up();
    await settle(page);
    expect(await expectPackedRows(page, "resize")).toContainEqual(["swap", "ram", "quick-actions"]);
    const now = (await card.boundingBox())!;
    expect(now.width).toBeGreaterThan(was.width * 1.3);

    await page.reload();
    await expect(page.locator("[data-widget]").first()).toBeVisible();
    await editToggle(page).click(); // the same cards as before: Edit mode shows unavailable ones too
    await settle(page);
    expect(await expectPackedRows(page, "reload")).toContainEqual(["swap", "ram", "quick-actions"]);
    expect(Math.abs((await card.boundingBox())!.width - now.width)).toBeLessThanOrEqual(1.5);
  });

  test("long storage tables scroll inside their card under a sticky header", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubNas(page);
    await openDashboard(page);
    for (const id of ["mounts", "filesystems"]) {
      const card = page.locator(`[data-widget="${id}"]`);
      await card.evaluate((el) => el.scrollIntoView({ block: "center" })); // clear of the sticky top bar
      await expect(card.locator("tbody tr").nth(25)).toBeAttached();
      expect((await card.boundingBox())!.height, `${id} stays bounded`).toBeLessThanOrEqual(400);
      const body = card.locator(".pi-widget-body");
      await expect(body).toHaveAttribute("tabindex", "0"); // scrollable by keyboard
      const head = await body.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        const th = el.querySelector("thead th")!.getBoundingClientRect();
        const hit = document.elementFromPoint(th.left + 4, th.top + th.height / 2);
        return { scrolled: el.scrollTop, offset: th.top - el.getBoundingClientRect().top, onTop: !!hit?.closest("thead") };
      });
      expect(head.scrolled).toBeGreaterThan(100);
      expect(Math.abs(head.offset)).toBeLessThanOrEqual(1);
      expect(head.onTop, `${id}: rows pass under the header`).toBe(true);
    }
  });
});

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("stacked, no grid, no resize handles, no Edit toggle", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-stack")).toBeVisible();
    await settle(page);
    await expect(page.getByTestId("dashboard-grid")).toHaveCount(0);
    await expect(page.locator(".react-resizable-handle, .pi-drag-handle")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit layout" })).toHaveCount(0);
    const xs = await page.locator("[data-widget]").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(xs).size).toBe(1);
  });

  test("stack follows the saved order", async ({ page }) => {
    await seedPrefs(page, JSON.stringify({ version: 1, layout: [{ i: "swap", x: 0, y: 0, w: 4, h: 4 }], hidden: [] }));
    await page.goto("/dashboard");
    await expect(page.locator("[data-widget]").first()).toHaveAttribute("data-widget", "swap");
  });
});
