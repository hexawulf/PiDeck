#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Shoot the 4.0 showcase assets (README / Docker Hub / landing
//              hero / OG image / demo-tour WebM) from the production build.
//              Runs ONLY inside the pinned Playwright image, writing into the
//              repo mount, so every committed image is made in that container:
//                SURVEY_BASE=http://127.0.0.1:5127 docker run --rm --network host \
//                  --user "$(id -u):$(id -g)" -v "$PWD":/repo -w /repo \
//                  mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd… \
//                  node scripts/visual/showcase.mjs
//              Outputs:
//                docs/screenshots/4.0/<screen>-<light|dark>.png  (1440 full page, phone 390)
//                client/public/showcase/hero-<light|dark>.png    (1440x900 above the fold)
//                client/public/og-image.png                       (1200x630)
//                docs/screenshots/4.0/demo-tour.webm            (tour walkthrough, transcode to <=1 MB after)
//              All screenshots use the fixed clock, frozen animations and no live
//              stream, exactly like scripts/visual/shots.mjs; demo data is synthetic.
// Modified:    2026-12-16
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.SURVEY_BASE || "http://127.0.0.1:5127";
const REPO = process.env.REPO_DIR || process.cwd();
const DOCS = path.join(REPO, "docs", "screenshots", "4.0");
const PUB = path.join(REPO, "client", "public", "showcase");
const FIXED = new Date("2026-06-15T12:00:00Z");
const FREEZE = '*{animation:none!important;transition:none!important} [data-testid="toast"]{display:none!important}';

const SCREENS = [
  ["dashboard", "/demo", null],
  ["fleet-cards", "/demo/hosts", null],
  ["fleet-table", "/demo/hosts", "fleet-view-table"],
  ["alerts", "/demo/alerts", null],
  ["logs", "/demo/logs", null],
  ["apps", "/demo/apps", null],
  ["palette", "/demo", "palette-button"],
];

fs.mkdirSync(DOCS, { recursive: true });
fs.mkdirSync(PUB, { recursive: true });

const browser = await chromium.launch();

async function newPage(viewport, theme) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript((t) => {
    try { window.localStorage.setItem("pideck-ui-theme", t); } catch { /* blocked */ }
  }, theme);
  const page = await context.newPage();
  await page.route("**/api/stream", (r) => r.abort());
  await page.clock.setFixedTime(FIXED);
  return { context, page };
}

async function settle(page) {
  await page.waitForTimeout(2000);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** The whole page with the viewport as tall as the page: in a fullPage shot the
 *  sticky sidebar would end, and the phone's bottom bar float, at the old height. */
async function shootPage(page, file) {
  const size = page.viewportSize();
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: size.width, height });
  await settle(page);
  await page.screenshot({ path: file, animations: "disabled", caret: "hide" });
  await page.setViewportSize(size);
}

// warm-up
{
  const { context, page } = await newPage({ width: 1440, height: 900 }, "light");
  await page.goto(`${BASE}/demo`, { waitUntil: "networkidle", timeout: 30_000 });
  await page.waitForTimeout(2000);
  await context.close();
}

for (const theme of ["light", "dark"]) {
  // README / Docker Hub set: full-page 1440
  {
    const { context, page } = await newPage({ width: 1440, height: 900 }, theme);
    for (const [name, p, click] of SCREENS) {
      await page.goto(`${BASE}${p}`, { waitUntil: "networkidle", timeout: 30_000 });
      await page.addStyleTag({ content: FREEZE });
      if (click) await page.getByTestId(click).click();
      await settle(page);
      const file = path.join(DOCS, `${name}-${theme}.png`);
      await shootPage(page, file);
      console.log(file);
    }
    // landing hero: above the fold only
    await page.goto(`${BASE}/demo`, { waitUntil: "networkidle", timeout: 30_000 });
    await page.addStyleTag({ content: FREEZE });
    await settle(page);
    const hero = path.join(PUB, `hero-${theme}.png`);
    await page.screenshot({ path: hero, animations: "disabled", caret: "hide" });
    console.log(hero);
    await context.close();
  }
  // phone shot
  {
    const { context, page } = await newPage({ width: 390, height: 844 }, theme);
    await page.goto(`${BASE}/demo/hosts`, { waitUntil: "networkidle", timeout: 30_000 });
    await page.addStyleTag({ content: FREEZE });
    await settle(page);
    const file = path.join(DOCS, `phone-${theme}.png`);
    await shootPage(page, file);
    console.log(file);
    await context.close();
  }
}

// OG image: 1200x630, light
{
  const { context, page } = await newPage({ width: 1200, height: 630 }, "light");
  await page.goto(`${BASE}/demo`, { waitUntil: "networkidle", timeout: 30_000 });
  await page.addStyleTag({ content: FREEZE });
  await settle(page);
  const og = path.join(REPO, "client", "public", "og-image.png");
  await page.screenshot({ path: og, animations: "disabled", caret: "hide" });
  console.log(og);
  await context.close();
}

// demo-tour WebM: walk the five tour steps in a "real" browser (webdriver off)
{
  const vidDir = fs.mkdtempSync("/tmp/pideck-vid-");
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: vidDir, size: { width: 1280, height: 720 } },
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    try { window.localStorage.setItem("pideck-ui-theme", "light"); } catch { /* blocked */ }
  });
  const page = await context.newPage();
  await page.route("**/api/stream", (r) => r.abort());
  await page.clock.setFixedTime(FIXED);
  await page.goto(`${BASE}/demo`, { waitUntil: "networkidle", timeout: 30_000 });
  await page.addStyleTag({ content: FREEZE });
  await page.waitForTimeout(1500);
  for (let i = 0; i < 4; i++) {
    await page.getByTestId("tour-next").click();
    await page.waitForTimeout(700);
  }
  await page.getByTestId("tour-next").click(); // Done
  await page.waitForTimeout(500);
  await page.goto(`${BASE}/demo/hosts`, { waitUntil: "networkidle", timeout: 30_000 });
  await page.waitForTimeout(1200);
  await page.close();
  await context.close();
  const video = page.video();
  const src = await video.path();
  const dest = path.join(DOCS, "demo-tour.webm");
  fs.copyFileSync(src, dest);
  const size = fs.statSync(dest).size;
  console.log(`${dest} (${size} bytes${size > 1_000_000 ? " — TRANSCODE NEEDED (>1 MB)" : " — within 1 MB"})`);
  fs.rmSync(vidDir, { recursive: true, force: true });
}

await browser.close();
console.log("done");
