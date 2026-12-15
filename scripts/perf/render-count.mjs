#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: React commit counts per poll on /dashboard (signed-in harness hub),
//              /demo and /demo/hosts?hosts=N. REQUIRES a profiling client build
//              (PIDeck_PROFILE=1 vite build served by the harness): production
//              react-dom never fires Profiler onRender. Reads
//              window.__pideckCommits (written by client/src/main.tsx).
//              Usage: node scripts/perf/render-count.mjs <baseURL> <passwordFile> <out.json> [seconds]
import { chromium } from "@playwright/test";
import fs from "node:fs";

const [baseURL, passwordFile, outFile, secondsArg] = process.argv.slice(2);
if (!baseURL || !passwordFile || !outFile) {
  console.error("usage: node scripts/perf/render-count.mjs <baseURL> <passwordFile> <out.json> [seconds]");
  process.exit(2);
}
const seconds = Number(secondsArg ?? 35);
const password = fs.readFileSync(passwordFile, "utf8").trim();

const ROUTES = [
  { name: "dashboard", path: "/dashboard", ready: '[data-widget="cpu"]', auth: true },
  { name: "demo", path: "/demo", ready: '[data-widget="cpu"]', auth: false },
  { name: "demo-hosts-50", path: "/demo/hosts?hosts=50", ready: '[data-testid="hosts-overview"]', auth: false },
];

async function measure(browser, route) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "X-Forwarded-Proto": "https" },
  });
  const page = await ctx.newPage();
  if (route.auth) {
    const login = await page.request.post(`${baseURL}/api/auth/login`, {
      data: { password },
      headers: { "Content-Type": "application/json", Origin: baseURL },
    });
    if (!login.ok()) throw new Error(`login failed: ${login.status()} ${await login.text()}`);
  }
  await page.goto(`${baseURL}${route.path}`, { waitUntil: "load", timeout: 60_000 });
  await page.locator(route.ready).first().waitFor({ timeout: 60_000 });
  // settle: let initial queries + lazy chunks finish
  await page.waitForTimeout(2_500);
  const sample = () =>
    page.evaluate(() => {
      const log = (window).__pideckCommits ?? [];
      return { count: log.length, maxActual: log.reduce((m, c) => Math.max(m, c.actualDuration), 0), sumActual: +log.reduce((s, c) => s + c.actualDuration, 0).toFixed(1) };
    });
  const t0 = Date.now();
  await sample(); // baseline count after settle
  const baseline = await sample();
  const windows = [];
  let prev = baseline;
  while (Date.now() - t0 < seconds * 1000) {
    await page.waitForTimeout(5_000);
    const cur = await sample();
    windows.push({ atSec: +((Date.now() - t0) / 1000).toFixed(1), commits: cur.count - prev.count, maxActual: +(cur.maxActual).toFixed(2) });
    prev = cur;
  }
  const total = await sample();
  await ctx.close();
  return {
    route: route.name,
    path: route.path,
    seconds: +((Date.now() - t0) / 1000).toFixed(1),
    commitsAfterSettle: baseline.count,
    totalCommits: total.count,
    sumActualDurationMs: total.sumActual,
    maxActualDurationMs: +total.maxActual.toFixed(2),
    perWindow: windows,
    commitsPerPollWindow: +(windows.reduce((s, w) => s + w.commits, 0) / Math.max(1, windows.length)).toFixed(2),
  };
}

const browser = await chromium.launch();
try {
  const results = [];
  for (const route of ROUTES) results.push(await measure(browser, route));
  const report = { baseURL, seconds, routes: results, generatedAt: new Date().toISOString() };
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + "\n");
  for (const r of results) {
    console.log(`${r.route}: total=${r.totalCommits} commits in ${r.seconds}s, per 5s window=${r.commitsPerPollWindow}, max actual=${r.maxActualDurationMs}ms, sum=${r.sumActualDurationMs}ms`);
  }
  console.log(`wrote ${outFile}`);
} finally {
  await browser.close();
}
