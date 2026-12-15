#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Perf harness entry point (WP S1). Measures a PRODUCTION build
//              (dist/, from `npm run build`) and writes one JSON report:
//                - bundle: per-route initial JS (raw + gzip) from the Vite manifest
//                - lab: LCP/FCP/TBT/INP/heap on /demo, fixed clock+seed, 4x CPU,
//                  Fast 3G, median of --runs runs (scripts/perf/lab-demo.mjs)
//                - counter: requests and bytes per minute over --counter-seconds on
//                  a signed-in /dashboard against the harness hub (counter.mjs)
//              With --compare-to <file> the medians are compared to an earlier
//              report and the per-metric relative difference is recorded as the
//              run-to-run noise of the harness on the same build.
// Usage:       PIDECK_TEST_PG_URL=postgres://… PERF_LOG=… \
//                node scripts/perf/run-all.mjs --out perf/baseline-3.3.0.json \
//                  --label 3.3.0 --runs 5 --counter-seconds 300 [--compare-to perf/prev.json]
//              Env: PERF_PORT (5127), PERF_PASSWORD_FILE (.e2e/perf-password),
//                   PERF_DB_NAME (pideck_perf), PERF_LOG (harness log in the run folder).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CPU_RATE, FIXED_NOW, NETWORK, runLab } from "./lab-demo.mjs";
import { runCounter } from "./counter.mjs";
import { PERF_PORT, prepareDatabase, ROOT, startHub } from "./hub.mjs";

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}

const out = arg("--out", "perf/perf-report.json");
const label = arg("--label", "dev");
const runs = Number(arg("--runs", "5"));
const counterSeconds = Number(arg("--counter-seconds", "300"));
const compareTo = arg("--compare-to", null);
const baseURLArg = arg("--base-url", null); // reuse an already-running harness hub

if (!process.env.PIDECK_TEST_PG_URL && !baseURLArg) {
  console.error("PIDECK_TEST_PG_URL is required (scratch Postgres admin URL), or pass --base-url to reuse a running harness hub.");
  process.exit(1);
}

const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }).toString().trim();
const bundleJson = execFileSync("node", ["scripts/bundle-report.mjs", "--json"], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString();
const bundle = JSON.parse(bundleJson);

let hub = null;
const baseURL = baseURLArg ?? `http://127.0.0.1:${PERF_PORT}`;
try {
  if (!baseURLArg) {
    const dbUrl = await prepareDatabase(process.env.PIDECK_TEST_PG_URL);
    hub = await startHub({ port: PERF_PORT, dbUrl });
  }
  const lab = await runLab({ baseURL, runs });
  const counter = counterSeconds > 0 ? await runCounter({ baseURL, passwordFile: process.env.PERF_PASSWORD_FILE ?? path.join(ROOT, ".e2e/perf-password"), seconds: counterSeconds }) : null;

  const report = {
    label,
    generatedAt: new Date().toISOString(),
    gitCommit,
    harness: {
      build: "dist/ (npm run build)",
      lab: { route: "/demo", fixedNow: new Date(FIXED_NOW).toISOString(), cpuRate: CPU_RATE, network: NETWORK, runs, interactions: "switch host, open palette, change chart range, open logs" },
      counter: counter ? { route: "/dashboard", signedIn: true, seconds: counter.seconds } : null,
    },
    bundle: {
      routes: Object.fromEntries(Object.entries(bundle.routes).map(([k, v]) => [k, { rawKb: v.rawKb, gzKb: v.gzKb, chunks: v.files.length }])),
      largestChunk: { file: bundle.largestChunk.file, rawKb: bundle.largestChunk.rawKb, gzKb: bundle.largestChunk.gzKb },
      topChunks: bundle.topChunks.map((c) => ({ file: c.file, rawKb: c.rawKb, gzKb: c.gzKb })),
    },
    lab,
    counter,
  };

  if (compareTo) {
    const prev = JSON.parse(fs.readFileSync(path.resolve(ROOT, compareTo), "utf8"));
    const noise = {};
    for (const k of Object.keys(lab.median)) {
      const a = lab.median[k];
      const b = prev.lab?.median?.[k];
      if (typeof a === "number" && typeof b === "number" && b !== 0) noise[k] = +((Math.abs(a - b) / Math.abs(b)) * 100).toFixed(2);
      else if (typeof a === "number" && typeof b === "number") noise[k] = a === b ? 0 : 100;
    }
    report.noise = { vs: compareTo, vsLabel: prev.label, maxRelDiffPercent: Math.max(...Object.values(noise), 0), perMetricPercent: noise };
  }

  fs.mkdirSync(path.dirname(path.resolve(ROOT, out)), { recursive: true });
  fs.writeFileSync(path.resolve(ROOT, out), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[perf] wrote ${out}`);
  console.log(`[perf] lab median: ${JSON.stringify(lab.median)}`);
  if (counter) console.log(`[perf] counter: ${counter.requestsPerMin} req/min, ${counter.bytesPerMin} B/min over ${counter.seconds}s`);
  if (report.noise) console.log(`[perf] noise vs ${compareTo}: max rel diff ${report.noise.maxRelDiffPercent}%`);
} finally {
  if (hub) await hub.stop();
}
