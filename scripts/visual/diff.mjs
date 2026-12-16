#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Pixel-diff two screenshot directories (scripts/visual/shots.mjs
//              output). Decoding happens in a headless Chromium page via canvas,
//              so there is NO extra npm dependency. Exit 1 with a per-file report
//              when any pixel differs. `--plant N` shifts the B images N px to the
//              right before comparing — used by run-check.mjs to prove a planted
//              2 px shift FAILS (self-test), while two clean runs must agree exactly.
// Usage:       node scripts/visual/diff.mjs <dirA> <dirB> [--plant N]
// Modified:    2026-12-16
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const [dirA, dirB] = process.argv.slice(2, 4);
const plantIdx = process.argv.indexOf("--plant");
const plant = plantIdx >= 0 ? Number(process.argv[plantIdx + 1]) : 0;
if (!dirA || !dirB) {
  console.error("usage: node scripts/visual/diff.mjs <dirA> <dirB> [--plant N]");
  process.exit(64);
}

const filesA = fs.readdirSync(dirA).filter((f) => f.endsWith(".png")).sort();
const filesB = new Set(fs.readdirSync(dirB).filter((f) => f.endsWith(".png")));
const missing = filesA.filter((f) => !filesB.has(f));
if (missing.length) {
  console.error(`files missing in B: ${missing.join(", ")}`);
  process.exit(1);
}

const browser = await chromium.launch();
const page = await browser.newPage();
const rows = [];
for (const f of filesA) {
  const a = fs.readFileSync(path.join(dirA, f)).toString("base64");
  const b = fs.readFileSync(path.join(dirB, f)).toString("base64");
  const diff = await page.evaluate(async ([a64, b64, plant]) => {
    const load = (b64) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = `data:image/png;base64,${b64}`;
    });
    const ia = await load(a64);
    const ib = await load(b64);
    if (ia.width !== ib.width || ia.height !== ib.height) {
      return { error: `size ${ia.width}x${ia.height} != ${ib.width}x${ib.height}` };
    }
    const c = document.createElement("canvas");
    c.width = ia.width; c.height = ia.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(ia, 0, 0);
    const da = ctx.getImageData(0, 0, c.width, c.height).data;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(ib, plant, 0); // planted shift
    const db = ctx.getImageData(0, 0, c.width, c.height).data;
    let changed = 0;
    for (let i = 0; i < da.length; i += 4) {
      if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2] || da[i + 3] !== db[i + 3]) changed++;
    }
    return { changed, total: (da.length / 4) };
  }, [a, b, plant]);
  rows.push({ file: f, ...diff });
}
await browser.close();

let bad = 0;
for (const r of rows) {
  if (r.error) {
    console.log(`DIFF ${r.file}: ${r.error}`);
    bad++;
  } else if (r.changed > 0) {
    console.log(`DIFF ${r.file}: ${r.changed}/${r.total} px changed (${(100 * r.changed / r.total).toFixed(3)}%)`);
    bad++;
  } else {
    console.log(`same ${r.file}`);
  }
}
console.log(bad ? `RESULT: FAIL (${bad}/${rows.length} files differ${plant ? `, planted shift ${plant}px` : ""})` : `RESULT: OK (${rows.length} files identical${plant ? ` — but plant=${plant} should have failed!` : ""})`);
process.exit(bad ? 1 : 0);
