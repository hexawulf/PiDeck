// S2 (perf/uplot-charts): the history charts are one uPlot canvas per widget.
// Canvas has no DOM nodes to select, so these tests read what is really drawn —
// pixels from the canvas — and values from the live uPlot instance
// (element.__uplot). Demo mode supplies deterministic synthetic data (fixed
// seed); the signed-in hub with route stubs covers the empty-series cases.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const chartRoot = (page: Page, widget: string) => page.locator(`[data-widget="${widget}"] [data-chart-root]`);

/** Structural view of the live uPlot instance hanging off the chart root element. */
type UPlotLike = {
  data: (number | null)[][];
  scales: { x: { min: number; max: number }; y: { min: number; max: number } };
  width: number;
  height: number;
  cursor: { left: number; idx: number | null };
  series: { stroke: string | ((self: UPlotLike, i: number) => string) }[];
  valToPos: (val: number, key: string, canvasPixels?: boolean) => number;
};
// NOTE: inside page.evaluate callbacks the instance access is inlined —
// Playwright serializes the callback, so module-scope helpers don't exist there.

/** Snapshot of the live uPlot instance (data, scales, resolved strokes). */
function uplotOf(page: Page, widget: string) {
  return chartRoot(page, widget).evaluate((el) => {
    const u = (el as unknown as { __uplot?: UPlotLike }).__uplot ?? null;
    if (!u) return null;
    return {
      xs: Array.from(u.data[0]) as number[],
      cols: u.data.slice(1).map((c) => Array.from(c)),
      xMin: u.scales.x.min as number,
      xMax: u.scales.x.max as number,
      yMin: u.scales.y.min as number,
      yMax: u.scales.y.max as number,
      width: u.width as number,
      height: u.height as number,
      cursorLeft: u.cursor.left as number,
      strokes: u.series.slice(1).map((s, i) => (typeof s.stroke === "function" ? s.stroke(u, i + 1) : s.stroke)),
    };
  });
}

/** Scan the canvas for pixels near `rgb` and return their y-extent (canvas px). */
function strokeScan(page: Page, widget: string, rgb: [number, number, number]) {
  return chartRoot(page, widget).evaluate(
    (el, [r, g, b]) => {
      const canvas = el.querySelector("canvas") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d")!;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let minY = Infinity;
      let maxY = -Infinity;
      let count = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4;
          if (img[i + 3] > 200 && Math.abs(img[i] - r) < 14 && Math.abs(img[i + 1] - g) < 14 && Math.abs(img[i + 2] - b) < 14) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            count++;
          }
        }
      }
      return { minY, maxY, count, w: canvas.width, h: canvas.height };
    },
    rgb,
  );
}

/** rgb() of a CSS colour string, resolved in-page. */
function cssRgb(page: Page, cssColor: string) {
  return page.evaluate((c) => {
    const d = document.createElement("div");
    d.style.color = c;
    document.body.appendChild(d);
    const rgb = getComputedStyle(d).color;
    d.remove();
    return (rgb.match(/\d+/g) ?? []).map(Number) as [number, number, number];
  }, cssColor);
}

test.describe("uPlot history charts (S2)", () => {
  test("demo dashboard renders both charts, draws token-coloured pixels, axe 0, no CSP violation", async ({ page }) => {
    page.addInitScript(() => {
      (window as unknown as { __csp: string[] }).__csp = [];
      document.addEventListener("securitypolicyviolation", (e) =>
        (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await page.goto("/demo");
    for (const [widget, tokenName] of [["disk-io", "--pi-chart-1"], ["net-bandwidth", "--pi-chart-3"]] as const) {
      const root = chartRoot(page, widget);
      await expect(root.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
      const u = await uplotOf(page, widget);
      expect(u).not.toBeNull();
      expect(u!.xs.length).toBeGreaterThan(10);
      expect(u!.cols.length).toBe(2);
      // stroke resolves to this widget's --pi-chart-* token
      const token = await page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), tokenName);
      expect(u!.strokes[0]).toBe(token);
      // and that colour is really on the canvas
      const scan = await strokeScan(page, widget, await cssRgb(page, u!.strokes[0]));
      expect(scan.count).toBeGreaterThan(50);
    }
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}) ${n.target}`))).toEqual([]);
  });

  test("live theme switch re-resolves canvas colours from the --pi-* tokens", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("pideck-ui-theme", "light"));
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const light = await uplotOf(page, "disk-io");
    const lightScan = await strokeScan(page, "disk-io", await cssRgb(page, light!.strokes[0]));
    expect(lightScan.count).toBeGreaterThan(50);
    await page.getByTestId("theme-toggle").click();
    await expect.poll(async () => (await uplotOf(page, "disk-io"))!.strokes[0]).not.toBe(light!.strokes[0]);
    const dark = await uplotOf(page, "disk-io");
    const tokenDark = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pi-chart-1").trim());
    expect(dark!.strokes[0]).toBe(tokenDark);
    const darkScan = await strokeScan(page, "disk-io", await cssRgb(page, dark!.strokes[0]));
    expect(darkScan.count).toBeGreaterThan(50);
  });

  test("gaps stay gaps: a hole in the samples breaks the line and leaves the gap column empty", async ({ page }) => {
    const now = Date.now();
    // 60 one-minute rows with a 10-minute hole (minutes 30..39 missing)
    const rows = Array.from({ length: 60 }, (_, i) => {
      if (i >= 30 && i < 40) return null;
      return {
        id: i + 1,
        timestamp: new Date(now - (60 - i) * 60_000).toISOString().replace("T", " ").replace("Z", ""),
        cpuUsage: 20, memoryUsage: 30, temperature: 50, diskReadSpeed: 100 + i, diskWriteSpeed: 50 + i, networkRx: 10, networkTx: 5,
      };
    }).filter((r) => r !== null);
    await page.route(/\/api\/(system\/history|history)/, (route) => route.fulfill({ json: rows }));
    await page.goto("/dashboard");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const u = await uplotOf(page, "disk-io");
    const nulls = u!.cols[0].filter((v) => v === null).length;
    expect(nulls).toBeGreaterThan(0); // the hole is a null row in the plotted data
    // and the canvas has no stroke pixels across the gap column
    const gapIdx = u!.cols[0].findIndex((v) => v === null);
    const gapScan = await chartRoot(page, "disk-io").evaluate(
      (el, idx) => {
        const u = (el as unknown as { __uplot?: UPlotLike }).__uplot!;
        const canvas = el.querySelector("canvas") as HTMLCanvasElement;
        const ctx = canvas.getContext("2d")!;
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const stroke = typeof u.series[1].stroke === "function" ? u.series[1].stroke(u, 1) : u.series[1].stroke;
        const probe = document.createElement("div");
        probe.style.color = stroke;
        document.body.appendChild(probe);
        const [r, g, b] = (getComputedStyle(probe).color.match(/\d+/g) ?? []).map(Number);
        probe.remove();
        const x = u.valToPos(u.data[0][idx], "x", true);
        let hits = 0;
        for (let xx = Math.max(0, Math.floor(x) - 2); xx <= Math.min(canvas.width - 1, Math.ceil(x) + 2); xx++) {
          for (let y = 0; y < canvas.height; y++) {
            const i = (y * canvas.width + xx) * 4;
            if (img[i + 3] > 200 && Math.abs(img[i] - r) < 14 && Math.abs(img[i + 1] - g) < 14 && Math.abs(img[i + 2] - b) < 14) hits++;
          }
        }
        return hits;
      },
      gapIdx,
    );
    expect(gapScan).toBe(0);
    const summary = await page.getByTestId("chart-summary-disk-io").textContent();
    expect(summary).toContain("gaps");
  });

  test("all ranges including 90d re-scale the x axis and keep data", async ({ page }) => {
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const group = page.locator('[role="group"][aria-label="Disk I/O time range"]');
    const expectedMs: Record<string, number> = {
      "15m": 15 * 60_000, "1h": 3_600_000, "6h": 6 * 3_600_000, "24h": 86_400_000,
      "3d": 3 * 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000, "90d": 90 * 86_400_000,
    };
    const offered = await group.getByRole("button").allTextContents();
    expect(offered).toContain("90d"); // rollups cover 90d in the demo
    for (const range of offered) {
      await group.getByRole("button", { name: range, exact: true }).click();
      await expect.poll(async () => (await uplotOf(page, "disk-io"))!.xs.length).toBeGreaterThan(0);
      const u = await uplotOf(page, "disk-io");
      const spanS = u!.xMax - u!.xMin;
      expect(Math.abs(spanS * 1000 - expectedMs[range])).toBeLessThan(2 * 60_000); // domain follows the range
      expect(u!.xs[0]).toBeGreaterThanOrEqual(u!.xMin - 1);
      expect(u!.xs[u!.xs.length - 1]).toBeLessThanOrEqual(u!.xMax + 1);
    }
  });

  test("curves do not overshoot the data (canvas pixels within the data's y-extent)", async ({ page }) => {
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const res = await chartRoot(page, "disk-io").evaluate((el) => {
      const u = (el as unknown as { __uplot?: UPlotLike }).__uplot!;
      const canvas = el.querySelector("canvas") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d")!;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const stroke = typeof u.series[1].stroke === "function" ? u.series[1].stroke(u, 1) : u.series[1].stroke;
      const probe = document.createElement("div");
      probe.style.color = stroke;
      document.body.appendChild(probe);
      const [r, g, b] = (getComputedStyle(probe).color.match(/\d+/g) ?? []).map(Number);
      probe.remove();
      const vals = u.data[1].filter((v): v is number => v != null);
      const topPos = u.valToPos(Math.max(...vals), "y", true); // max value → smallest y
      const bottomPos = u.valToPos(Math.min(...vals), "y", true);
      let minY = Infinity, maxY = -Infinity;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4;
          if (img[i + 3] > 200 && Math.abs(img[i] - r) < 14 && Math.abs(img[i + 1] - g) < 14 && Math.abs(img[i + 2] - b) < 14) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { minY, maxY, topPos, bottomPos };
    });
    expect(res.minY).toBeGreaterThanOrEqual(res.topPos - 3); // never above the data max (line width + AA)
    expect(res.maxY).toBeLessThanOrEqual(res.bottomPos + 3); // never below the data min (line width + AA)
  });

  test("resize (390 px → 1440 px) resizes the live chart", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const narrow = await uplotOf(page, "disk-io");
    expect(narrow!.width).toBeLessThanOrEqual(390);
    const box = await chartRoot(page, "disk-io").boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 1);
    await page.setViewportSize({ width: 1440, height: 900 });
    // From 1024 px on the grid is loaded and the chart is built again: for a moment there is none (null), so ask again.
    await expect
      .poll(async () => (await uplotOf(page, "disk-io"))?.width ?? 0)
      .toBeGreaterThan(narrow!.width + 100); // ResizeObserver resized the live chart
  });

  test("host switch recreates the charts; crosshair syncs across the two charts of a host", async ({ page }) => {
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const before = await page.locator(".uplot").count();
    expect(before).toBe(2); // disk-io + net-bw
    // 4.0: the sidebar host list starts expanded; open it only if collapsed
    const swBtn = page.getByTestId("host-switcher").getByRole("button", { name: /switch host/i });
    if ((await swBtn.getAttribute("aria-expanded")) !== "true") await swBtn.click();
    await expect(page.getByTestId("host-switcher").locator("a[data-host]").first()).toBeVisible();
    await page.getByTestId("host-switcher").locator('[data-host="pi-media"]').click();
    await page.waitForURL(/\/demo\/h\/pi-media\/dashboard$/);
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    expect(await page.locator(".uplot").count()).toBe(2); // no leaked instances from the old host
    // move the mouse over the disk-io chart → the net-bandwidth chart's cursor follows (sync key)
    await chartRoot(page, "disk-io").scrollIntoViewIfNeeded();
    const dio = await chartRoot(page, "disk-io").boundingBox();
    await page.mouse.move(dio!.x + dio!.width * 0.5, dio!.y + dio!.height * 0.5);
    await expect.poll(async () => (await uplotOf(page, "net-bandwidth"))!.cursorLeft).toBeGreaterThan(0);
  });

  test("unmount leaves no chart instance or listener behind", async ({ page }) => {
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    expect(await page.locator(".uplot").count()).toBe(2);
    await page.goto("/demo/hosts");
    await expect(page.getByTestId("host-tile-local")).toBeVisible();
    expect(await page.locator("[data-chart-root]").count()).toBe(0);
    expect(await page.locator(".uplot").count()).toBe(0);
  });

  test("drag to zoom narrows the x scale; the reset button restores it", async ({ page }) => {
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const full = await uplotOf(page, "disk-io");
    const fullSpan = full!.xMax - full!.xMin;
    await chartRoot(page, "disk-io").scrollIntoViewIfNeeded();
    const box = await chartRoot(page, "disk-io").boundingBox();
    await page.mouse.move(box!.x + box!.width * 0.2, box!.y + box!.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.7, box!.y + box!.height * 0.5, { steps: 8 });
    await page.mouse.up();
    const zoomed = await uplotOf(page, "disk-io");
    expect(zoomed!.xMax - zoomed!.xMin).toBeLessThan(fullSpan * 0.75);
    await expect(page.getByTestId("chart-reset-disk-io")).toBeVisible();
    await page.getByTestId("chart-reset-disk-io").click();
    const reset = await uplotOf(page, "disk-io");
    expect(Math.abs(reset!.xMax - reset!.xMin - fullSpan)).toBeLessThan(2);
    await expect(page.getByTestId("chart-reset-disk-io")).toHaveCount(0);
  });

  test("the data table and the aria summary match the plotted values", async ({ page }) => {
    await page.goto("/demo");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const u = await uplotOf(page, "disk-io");
    const summary = await page.getByTestId("chart-summary-disk-io").textContent();
    await page.getByTestId("chart-table-toggle-disk-io").click();
    const table = page.getByTestId("chart-table-disk-io");
    await expect(table).toBeVisible();
    const rows = await table.locator("tbody tr").allTextContents();
    expect(rows.length).toBe(u!.xs.length);
    // spot-check first, middle and last rows against the live instance data
    for (const i of [0, Math.floor(rows.length / 2), rows.length - 1]) {
      const t = new Date(u!.xs[i] * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      expect(rows[i]).toContain(t);
      const v = u!.cols[0][i];
      if (v != null) expect(rows[i]).toContain(String(Math.round(v * 10) / 10).replace(/\.0$/, ""));
    }
    expect(summary).toContain("Read");
    expect(summary).toContain("Write");
    const min = Math.min(...u!.cols[0].filter((v) => v != null));
    const max = Math.max(...u!.cols[0].filter((v) => v != null));
    expect(summary).toContain(`min ${min}`);
    expect(summary).toContain(`max ${max}`);
    await page.getByTestId("chart-table-toggle-disk-io").click(); // back to the chart
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible();
  });

  test("empty and all-null series on the real hub render calmly", async ({ page }) => {
    const now = Date.now();
    // all-null disk speeds: chart renders, no stroke pixels, summary says "last none"
    await page.route(/\/api\/(system\/history|history)/, (route) =>
      route.fulfill({
        json: Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          timestamp: new Date(now - (20 - i) * 60_000).toISOString().replace("T", " ").replace("Z", ""),
          cpuUsage: 20, memoryUsage: 30, temperature: 50, diskReadSpeed: null, diskWriteSpeed: null, networkRx: 10, networkTx: 5,
        })),
      }),
    );
    await page.goto("/dashboard");
    await expect(chartRoot(page, "disk-io").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const u = await uplotOf(page, "disk-io");
    expect(u!.cols[0].every((v) => v === null)).toBe(true);
    const scan = await strokeScan(page, "disk-io", await cssRgb(page, u!.strokes[0]));
    expect(scan.count).toBe(0); // nothing drawn for an all-null series
    const summary = await page.getByTestId("chart-summary-disk-io").textContent();
    expect(summary).toContain("last none");
    // no rows at all: the widget's empty state, no canvas
    await page.route(/\/api\/(system\/history|history)/, (route) => route.fulfill({ json: [] }));
    await page.reload();
    await expect(page.locator('[data-widget="disk-io"]')).toContainText("No samples in the last 1h");
    expect(await page.locator("[data-chart-root]").count()).toBe(0);
  });

  test("the y axis starts at zero, so a small dip never looks like a collapse", async ({ page }) => {
    await page.goto("/demo");
    for (const widget of ["disk-io", "net-bandwidth"]) {
      await expect(chartRoot(page, widget).locator("canvas").first()).toBeVisible({ timeout: 30_000 });
      const u = await uplotOf(page, widget);
      const max = Math.max(...u!.cols.flat().filter((v): v is number => v !== null));
      expect(u!.yMin).toBe(0);
      expect(u!.yMax).toBeGreaterThanOrEqual(max);
    }
  });

  for (const width of [390, 1440]) {
    test(`axis labels, legend and caption fit the card without scrolling at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/demo");
      for (const widget of ["disk-io", "net-bandwidth"]) {
        const root = chartRoot(page, widget);
        await expect(root.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
        await expect(page.locator(`[data-widget="${widget}"] .u-legend`)).toBeVisible();
        await page.waitForTimeout(500); // a size feedback loop would grow the canvas every frame
        const g = await root.evaluate((el) => {
          const body = el.closest(".pi-widget-body")!;
          const box = el.closest("[data-chart-box]")!.getBoundingClientRect();
          const legend = body.querySelector(".u-legend")!.getBoundingClientRect();
          const caption = [...body.querySelectorAll("p")].at(-1)!.getBoundingClientRect();
          return {
            bodyOverflow: body.scrollHeight - body.clientHeight,
            canvasHeight: el.querySelector("canvas")!.getBoundingClientRect().height,
            legendBelowRoot: legend.bottom - box.bottom,
            legendOverCaption: legend.bottom - caption.top,
          };
        });
        expect(g.canvasHeight, `${widget} canvas height is bounded`).toBeLessThanOrEqual(220);
        expect(g.canvasHeight).toBeGreaterThan(120);
        expect(g.legendBelowRoot, `${widget} legend inside the chart box`).toBeLessThanOrEqual(1);
        expect(g.legendOverCaption, `${widget} legend above the caption`).toBeLessThanOrEqual(1);
        expect(g.bodyOverflow, `${widget} card needs no scrollbar`).toBeLessThanOrEqual(1);
      }
    });
  }

  test("a zoom survives new data: the hourly view must not jump back on the next poll", async ({ page }) => {
    let calls = 0;
    await page.route(/\/api\/(system\/history|history)/, (route) => {
      calls++;
      const now = Date.now();
      return route.fulfill({
        json: Array.from({ length: 50 }, (_, i) => ({
          id: i + 1,
          timestamp: new Date(now - (50 - i) * 60_000).toISOString().replace("T", " ").replace("Z", ""),
          cpuUsage: 20, memoryUsage: 30, temperature: 50, diskReadSpeed: 100 + i + calls, diskWriteSpeed: 50 + i, networkRx: 10, networkTx: 5,
        })),
      });
    });
    await page.goto("/dashboard");
    const root = chartRoot(page, "disk-io");
    await expect(root.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    await root.scrollIntoViewIfNeeded();
    const box = (await root.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByTestId("chart-reset-disk-io")).toBeVisible();
    const before = (await uplotOf(page, "disk-io"))!;
    const seen = calls;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect.poll(() => calls).toBeGreaterThan(seen);
    await expect.poll(async () => (await uplotOf(page, "disk-io"))!.cols[0][0]).not.toBe(before.cols[0][0]);
    const after = (await uplotOf(page, "disk-io"))!;
    expect(after.xMin).toBeCloseTo(before.xMin, 0);
    expect(after.xMax).toBeCloseTo(before.xMax, 0);
    await page.getByTestId("chart-reset-disk-io").click();
    const reset = (await uplotOf(page, "disk-io"))!;
    expect(reset.xMax - reset.xMin).toBeCloseTo(3600, 0); // the current hour, not the one from before the poll
    expect(Date.now() / 1000 - reset.xMax).toBeLessThan(30);
  });
});
