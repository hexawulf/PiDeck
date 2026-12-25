#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Shoot the 10 /demo screens in both themes with a fixed clock into
//              an output directory. Runs inside the pinned Playwright image
//              (mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd…) — the SAME
//              command locally (via docker) and in CI (job `visual`):
//                SURVEY_BASE=http://127.0.0.1:5127 node scripts/visual/shots.mjs <outdir>
//              Needs a production build served on SURVEY_BASE (vite preview).
//              Animations are frozen so two runs are pixel-identical (noise = 0);
//              scripts/visual/diff.mjs proves a planted 2 px shift still fails.
// Modified:    2026-12-24
import { chromium } from "@playwright/test";
import fs from "node:fs";

const BASE = process.env.SURVEY_BASE || "http://127.0.0.1:5127";
const OUT = process.argv[2];
if (!OUT) {
  console.error("usage: SURVEY_BASE=http://127.0.0.1:5127 node scripts/visual/shots.mjs <outdir>");
  process.exit(64);
}
fs.mkdirSync(OUT, { recursive: true });

// The 10 /demo screens (dashboard, fleet cards + table, alerts, logs, apps, cron,
// settings, remote host, phone view).
const SCREENS = [
  ["dashboard", "/demo", null],
  ["fleet-cards", "/demo/hosts", null],
  ["fleet-table", "/demo/hosts", "fleet-view-table"],
  ["alerts", "/demo/alerts", null],
  ["logs", "/demo/logs", null],
  ["apps", "/demo/apps", null],
  ["cron", "/demo/cron", null],
  ["settings", "/demo/settings", null],
  ["remote-dashboard", "/demo/h/pi-media/dashboard", null],
];
const PHONE_SCREEN = ["phone", "/demo/hosts", null];
const FIXED = new Date("2026-06-15T12:00:00Z");
// Freeze animations and hide transient toasts (they are covered by E2E shots):
// the stability check needs two runs to be pixel-identical.
const FREEZE = '*{animation:none!important;transition:none!important} [data-testid="toast"]{display:none!important}';

// Always draw whole tiles. Patching old ones made rounded corners 1/255 lighter or
// darker, depending on the order in which the page loaded (about 1 run in 10).
const browser = await chromium.launch({ args: ["--disable-partial-raster"] });
// warm-up navigation: the first screen after launch can catch a canvas mid-draw
{
  const warm = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const wp = await warm.newPage();
  await wp.clock.setFixedTime(FIXED);
  await wp.goto(`${BASE}/demo`, { waitUntil: "networkidle", timeout: 30_000 });
  await wp.waitForTimeout(2000);
  await warm.close();
}
for (const theme of ["light", "dark"]) {
  // desktop pass: 1440x900
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    // theme via init script (localStorage is available even before documentElement
    // exists); the FREEZE stylesheet is injected with addStyleTag after every
    // navigation — an init script that touches document.documentElement can run
    // before it exists and then silently does nothing.
    await context.addInitScript((t) => {
      try { window.localStorage.setItem("pideck-ui-theme", t); } catch { /* blocked */ }
    }, theme);
    const page = await context.newPage();
    // no live stream: values come from the demo interceptor only, fully deterministic
    await page.route("**/api/stream", (r) => r.abort());
    await page.clock.setFixedTime(FIXED);
    for (const [name, path, click] of SCREENS) {
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 30_000 });
      await page.addStyleTag({ content: FREEZE });
      if (click) {
        await page.getByTestId(click).click();
      }
      await page.waitForTimeout(2000);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.screenshot({ path: `${OUT}/${name}-${theme}-1440.png`, fullPage: true, animations: "disabled", caret: "hide" });
      console.log(`${name}-${theme}-1440.png`);
    }
    await context.close();
  }
  // phone pass: 390x844
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await context.addInitScript((t) => {
      try { window.localStorage.setItem("pideck-ui-theme", t); } catch { /* blocked */ }
    }, theme);
    const page = await context.newPage();
    // no live stream: values come from the demo interceptor only, fully deterministic
    await page.route("**/api/stream", (r) => r.abort());
    await page.clock.setFixedTime(FIXED);
    const [name, path] = PHONE_SCREEN;
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 30_000 });
    await page.addStyleTag({ content: FREEZE });
    await page.waitForTimeout(2000);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.screenshot({ path: `${OUT}/${name}-${theme}-390.png`, fullPage: true, animations: "disabled", caret: "hide" });
    console.log(`${name}-${theme}-390.png`);
    await context.close();
  }
}
await browser.close();
console.log("done");
