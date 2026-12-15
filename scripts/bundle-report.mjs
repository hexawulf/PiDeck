#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Read the Vite manifest in dist/public/.vite/manifest.json,
//              compute per-route initial JS (raw + gzip) by traversing static
//              imports, and optionally enforce perf/bundle-budget.json (--check).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const check = args.includes("--check");
const jsonMode = args.includes("--json");
const distIdx = args.indexOf("--dist");
const distDir = distIdx >= 0 && args[distIdx + 1] ? path.resolve(args[distIdx + 1]) : path.join(ROOT, "dist/public");
const manifestPath = path.join(distDir, ".vite/manifest.json");
const budgetPath = path.join(ROOT, "perf/bundle-budget.json");

if (!fs.existsSync(manifestPath)) {
  console.error(`[bundle-report] Manifest not found at ${manifestPath}. Run npm run build:client first.`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const entries = Object.entries(manifest);
const sizeCache = new Map();

function fileSize(relFile) {
  if (sizeCache.has(relFile)) return sizeCache.get(relFile);
  const abs = path.join(distDir, relFile);
  const buf = fs.readFileSync(abs);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  const info = { raw: buf.length, gz };
  sizeCache.set(relFile, info);
  return info;
}

/** Traverse static `imports` (not `dynamicImports`) from one or more manifest keys. */
function measureKeys(startKeys) {
  const visitedKeys = new Set();
  const jsFiles = new Set();
  const queue = [...startKeys];
  while (queue.length) {
    const key = queue.shift();
    if (!key || visitedKeys.has(key) || !manifest[key]) continue;
    visitedKeys.add(key);
    const node = manifest[key];
    if (node.file && node.file.endsWith(".js")) {
      jsFiles.add(node.file);
    }
    for (const imp of node.imports ?? []) {
      queue.push(imp);
    }
  }
  let raw = 0;
  let gz = 0;
  const files = [...jsFiles].sort();
  for (const f of files) {
    const s = fileSize(f);
    raw += s.raw;
    gz += s.gz;
  }
  return {
    files,
    raw,
    gz,
    rawKb: +(raw / 1024).toFixed(1),
    gzKb: +(gz / 1024).toFixed(1),
  };
}

function findManifestKey(suffix) {
  const hit = entries.find(([k]) => k === suffix || k.endsWith("/" + suffix) || k.endsWith(suffix));
  return hit ? hit[0] : null;
}

const entryKey = entries.find(([, v]) => v.isEntry)?.[0];
if (!entryKey) {
  console.error("[bundle-report] No entry chunk found in Vite manifest.");
  process.exit(1);
}

const landingKey = findManifestKey("pages/landing.tsx");
const loginKey = findManifestKey("pages/login.tsx");
const demoKey = findManifestKey("pages/demo.tsx");
const appKey = findManifestKey("components/authenticated-app.tsx");
const dashKey = findManifestKey("pages/dashboard.tsx");

const routes = {
  "/": measureKeys([entryKey, landingKey].filter(Boolean)),
  "/login": measureKeys([entryKey, loginKey].filter(Boolean)),
  "/demo": measureKeys([entryKey, demoKey].filter(Boolean)),
  "/dashboard": measureKeys([entryKey, appKey, dashKey].filter(Boolean)),
};

const allJs = fs
  .readdirSync(path.join(distDir, "assets"))
  .filter((f) => f.endsWith(".js"))
  .map((f) => {
    const s = fileSize(`assets/${f}`);
    return { file: `assets/${f}`, raw: s.raw, gz: s.gz, rawKb: +(s.raw / 1024).toFixed(1), gzKb: +(s.gz / 1024).toFixed(1) };
  })
  .sort((a, b) => b.gz - a.gz);

const largestChunk = allJs[0] ?? { file: "(none)", raw: 0, gz: 0, rawKb: 0, gzKb: 0 };
const report = {
  entry: measureKeys([entryKey]),
  routes,
  largestChunk,
  topChunks: allJs.slice(0, 10),
};

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log("Route initial JS (static imports from Vite manifest):");
  for (const [route, stats] of Object.entries(routes)) {
    console.log(`  ${route.padEnd(12)} ${String(stats.rawKb).padStart(7)} KB raw | ${String(stats.gzKb).padStart(6)} KB gz (${stats.files.length} chunks)`);
  }
  console.log(`Largest single chunk: ${largestChunk.file} (${largestChunk.rawKb} KB raw | ${largestChunk.gzKb} KB gz)`);
}

if (check) {
  const budget = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
  const failures = [];
  for (const [route, limit] of Object.entries(budget.routes ?? {})) {
    const actual = routes[route];
    if (!actual) {
      failures.push(`Route ${route} missing from bundle report`);
      continue;
    }
    if (actual.gzKb > limit.maxGzKb) {
      failures.push(`Route ${route} initial JS ${actual.gzKb} KB gz exceeds budget ${limit.maxGzKb} KB gz`);
    }
  }
  if (typeof budget.maxSingleChunkGzKb === "number" && largestChunk.gzKb > budget.maxSingleChunkGzKb) {
    failures.push(`Largest chunk ${largestChunk.file} (${largestChunk.gzKb} KB gz) exceeds single-chunk budget ${budget.maxSingleChunkGzKb} KB gz`);
  }
  for (const c of budget.chunks ?? []) {
    const hit = allJs.find((f) => f.file.includes(c.name));
    if (!hit) {
      failures.push(`Chunk containing "${c.name}" not found in dist (expected a lazy chunk for it)`);
    } else if (hit.gzKb > c.maxGzKb) {
      failures.push(`Chunk ${hit.file} (${hit.gzKb} KB gz) exceeds its budget ${c.maxGzKb} KB gz`);
    }
  }
  if (failures.length > 0) {
    for (const f of failures) console.error(`[bundle-budget] FAIL: ${f}`);
    process.exit(1);
  }
  console.log("[bundle-budget] OK: all routes and chunks within budget.");
}
