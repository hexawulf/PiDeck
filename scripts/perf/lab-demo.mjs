#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Lab metrics on /demo with Playwright + CDP: fixed clock and seed
//              (page.clock.setFixedTime; the demo fleet always uses DEFAULT_DEMO_SEED),
//              4x CPU throttling, Fast 3G network, median of N runs. Measures
//              LCP, FCP, TBT (longtasks after FCP), INP (p98 + max of event entries
//              with an interactionId) for a scripted interaction set — switch host,
//              open the palette, change the chart range, open logs — plus JS heap
//              and the number of CSP violation reports. Pure measurement: it changes
//              no app state (demo mode, read-only synthetic fleet).
import { chromium } from "@playwright/test";

/** Fixed demo clock: 2026-06-15T12:00:00Z (a Monday, mid-day UTC). */
export const FIXED_NOW = Date.parse("2026-06-15T12:00:00.000Z");
/** DevTools "Fast 3G"-class profile: 150 ms RTT, 1.6 Mbit/s down, 768 kbit/s up. */
export const NETWORK = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (768 * 1024) / 8,
};
export const CPU_RATE = 4;

const INIT_SCRIPT = `
window.__perf = { lcp: null, fcp: null, longtasks: [], events: [], cspReports: 0 };
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) if (e.entryType === "largest-contentful-paint") window.__perf.lcp = e.startTime;
}).observe({ type: "largest-contentful-paint", buffered: true });
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) if (e.name === "first-contentful-paint") window.__perf.fcp = e.startTime;
}).observe({ type: "paint", buffered: true });
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) window.__perf.longtasks.push({ start: e.startTime, duration: e.duration });
}).observe({ type: "longtask", buffered: true });
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) if (e.interactionId) window.__perf.events.push(e.duration);
}).observe({ type: "event", buffered: true, durationThreshold: 16 });
window.__perf.snapshot = () => {
  const p = window.__perf;
  const fcp = p.fcp ?? 0;
  const tbt = p.longtasks.filter((t) => t.start >= fcp).reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0);
  const durations = [...p.events].sort((a, b) => a - b);
  const p98 = durations.length ? durations[Math.min(durations.length - 1, Math.ceil(0.98 * durations.length) - 1)] : 0;
  return {
    lcpMs: p.lcp === null ? null : +p.lcp.toFixed(1),
    fcpMs: p.fcp === null ? null : +p.fcp.toFixed(1),
    tbtMs: +tbt.toFixed(1),
    inpP98Ms: +p98.toFixed(1),
    inpMaxMs: durations.length ? +durations[durations.length - 1].toFixed(1) : 0,
    interactions: durations.length,
    heapBytes: performance.memory ? performance.memory.usedJSHeapSize : null,
    cspReports: p.cspReports,
  };
};
`;

/**
 * One lab run: fresh context, fixed clock, throttling, /demo walk.
 * The scripted interactions are exactly: switch host, open palette, change
 * chart range, open logs.
 */
async function runLabOnce({ baseURL }) {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.addInitScript(INIT_SCRIPT);
    await page.clock.install({ time: FIXED_NOW });
    await page.clock.setFixedTime(FIXED_NOW);
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/csp-report") {
        page.evaluate(() => { window.__perf.cspReports += 1; }).catch(() => {});
      }
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", NETWORK);
    await cdp.send("Performance.enable");

    await page.goto(`${baseURL}/demo`, { waitUntil: "load", timeout: 60_000 });
    await page.getByTestId("demo-banner").waitFor({ timeout: 30_000 });
    await page.locator('[data-widget="cpu"]').waitFor({ timeout: 60_000 });

    // 1) open the palette, type, close it
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("dash");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Command palette" }).waitFor({ state: "detached", timeout: 30_000 });

    // 2) change the chart range on the disk-io chart (24h → 1h)
    const rangeGroup = page.locator('[role="group"][aria-label="Disk I/O time range"]');
    await rangeGroup.getByRole("button", { name: "24h", exact: true }).click();
    await rangeGroup.getByRole("button", { name: "1h", exact: true }).click();

    // 3) switch host (host switcher → pi-media)
    // the sidebar's host list starts open (a click would close it); the 3.x dropdown starts closed
    const hostToggle = page.getByTestId("host-switcher").getByRole("button", { name: /switch host/i });
    if ((await hostToggle.getAttribute("aria-expanded")) !== "true") await hostToggle.click();
    await page.getByTestId("host-switcher").locator('[data-host="pi-media"]').click();
    await page.waitForURL(/\/demo\/h\/pi-media\/dashboard$/);
    await page.locator('[data-widget="system-info"]').waitFor({ timeout: 60_000 });

    // 4) open logs on the remote host, then back to its dashboard
    await page.getByTestId("section-tabs").getByRole("link", { name: "Logs", exact: true }).click();
    await page.waitForURL(/\/demo\/h\/pi-media\/logs$/);
    await page.getByTestId("section-tabs").getByRole("link", { name: "Dashboard", exact: true }).click();
    await page.waitForURL(/\/demo\/h\/pi-media\/dashboard$/);
    await page.locator('[data-widget="cpu"]').waitFor({ timeout: 60_000 });

    // let the last long tasks settle, then snapshot (heap from CDP: reliable in Chromium)
    await page.waitForTimeout(1500);
    const metrics = await page.evaluate(() => window.__perf.snapshot());
    const cdpMetrics = await cdp.send("Performance.getMetrics");
    const heap = cdpMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value;
    if (typeof heap === "number") metrics.heapBytes = Math.round(heap);
    await ctx.close();
    return { fixedNow: new Date(FIXED_NOW).toISOString(), cpuRate: CPU_RATE, network: { latency: NETWORK.latency, downBps: NETWORK.downloadThroughput, upBps: NETWORK.uploadThroughput }, ...metrics };
  } finally {
    await browser.close();
  }
}

function medianOf(runs, key) {
  const xs = runs.map((r) => r[key]).filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (!xs.length) return null;
  return xs[Math.floor(xs.length / 2)];
}

export async function runLab({ baseURL, runs = 5 }) {
  const results = [];
  for (let i = 0; i < runs; i++) {
    results.push(await runLabOnce({ baseURL }));
    process.stdout.write(`[perf-lab] run ${i + 1}/${runs} done\n`);
  }
  const keys = ["lcpMs", "fcpMs", "tbtMs", "inpP98Ms", "inpMaxMs", "heapBytes", "interactions", "cspReports"];
  const median = {};
  for (const k of keys) median[k] = medianOf(results, k);
  return { runs: results, median };
}
