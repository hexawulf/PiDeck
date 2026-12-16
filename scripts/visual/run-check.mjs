#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: The 4.0 visual gate, ONE command locally and in CI (job `visual`):
//              shoot the 10 /demo screens twice (A and B), diff them (must be
//              identical — animations are frozen, clock is fixed), then plant a 2 px
//              shift in B and diff again (must FAIL). Prints VISUAL CHECK PASSED.
//              Run inside the pinned Playwright image with a production build
//              served on SURVEY_BASE (default http://127.0.0.1:5127):
//                docker run --rm --network host -v "$PWD":/repo -w /repo \
//                  mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe \
//                  node scripts/visual/run-check.mjs
// Modified:    2026-12-16
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-visual-"));
const a = path.join(tmp, "a");
const b = path.join(tmp, "b");

const run = (args) => {
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  return r.status ?? 1;
};

console.log("== shots A");
if (run([path.join(here, "shots.mjs"), a]) !== 0) process.exit(1);
console.log("== shots B");
if (run([path.join(here, "shots.mjs"), b]) !== 0) process.exit(1);

console.log("== diff A vs B (must be identical)");
const clean = run([path.join(here, "diff.mjs"), a, b]);
if (clean !== 0) {
  console.error("VISUAL CHECK FAILED: two identical runs differ");
  process.exit(1);
}

console.log("== planted 2 px shift (diff must FAIL)");
const planted = run([path.join(here, "diff.mjs"), a, b, "--plant", "2"]);
if (planted === 0) {
  console.error("VISUAL CHECK FAILED: planted 2 px shift was NOT detected");
  process.exit(1);
}
console.log("planted 2 px shift detected as expected (diff exit=1)");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("VISUAL CHECK PASSED");
