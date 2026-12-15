#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Write .gz and .br copies of the compressible build output in
//              dist/public/assets (S4). The hub serves them with the right
//              Content-Encoding/Vary when the client asks (server/static.ts);
//              no compression middleware, /api stays no-store and ETag-free.
//              Pure build step: no new dependency (node:zlib). Idempotent:
//              a copy is rewritten only when the source is newer. Files under
//              MIN_BYTES are left alone (compression would not pay).
// Usage:       node scripts/precompress-assets.mjs [distPublicDir]
//              (default dist/public; hooked into npm run build:client and the
//              E2E server script)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_DIST_PUBLIC = path.join(ROOT, "dist", "public");

const COMPRESSIBLE = /\.(js|mjs|css|svg|json|html|txt|webmanifest|ico)$/;
const MIN_BYTES = 1024;

/** Compressible files in dir (non-recursive). Exported for tests. */
export function compressibleFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => COMPRESSIBLE.test(f) && fs.statSync(path.join(dir, f)).isFile() && fs.statSync(path.join(dir, f)).size >= MIN_BYTES)
    .sort();
}

/** Write <file>.gz / <file>.br next to file when missing or stale. Returns what was written. */
export function precompressFile(file, log = () => {}) {
  const src = fs.readFileSync(file);
  const out = [];
  for (const [ext, compress] of [[".gz", (b) => zlib.gzipSync(b, { level: 9 })], [".br", (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })]]) {
    const dest = file + ext;
    if (fs.existsSync(dest) && fs.statSync(dest).mtimeMs >= fs.statSync(file).mtimeMs) continue;
    fs.writeFileSync(dest, compress(src));
    out.push(ext);
    log(`  ${path.basename(dest)} (${fs.statSync(dest).size} B from ${src.length} B)`);
  }
  return out;
}

export function run(distPublic = DEFAULT_DIST_PUBLIC, log = console.log) {
  const dir = path.join(distPublic, "assets");
  const files = compressibleFiles(dir);
  let written = 0;
  for (const f of files) written += precompressFile(path.join(dir, f), log).length;
  log(`[precompress] ${files.length} compressible file(s) in ${path.relative(ROOT, dir)}, ${written} cop${written === 1 ? "y" : "ies"} written`);
  return { files: files.length, written };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_DIST_PUBLIC);
}
