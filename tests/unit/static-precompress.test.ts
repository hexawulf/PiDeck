// S4: precompressed /assets serving — encoding negotiation, Range parsing,
// and the build-time precompress script.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRange, pickEncoding } from "../../server/static";
import { compressibleFiles, precompressFile, run as precompressRun } from "../../scripts/precompress-assets.mjs";

describe("pickEncoding (S4)", () => {
  it("prefers br over gzip, falls back to gzip, then identity", () => {
    expect(pickEncoding("gzip, br", { br: true, gzip: true })).toBe("br");
    expect(pickEncoding("br, gzip", { br: true, gzip: true })).toBe("br");
    expect(pickEncoding("gzip", { br: true, gzip: true })).toBe("gzip");
    expect(pickEncoding("gzip;q=0.5, br;q=0.8", { br: true, gzip: true })).toBe("br");
    expect(pickEncoding("deflate", { br: true, gzip: true })).toBe("identity");
    expect(pickEncoding(undefined, { br: true, gzip: true })).toBe("identity");
    expect(pickEncoding("br;q=0, gzip", { br: true, gzip: true })).toBe("gzip");
    expect(pickEncoding("br, gzip", { br: false, gzip: true })).toBe("gzip");
    expect(pickEncoding("br", { br: false, gzip: false })).toBe("identity");
  });
});

describe("parseRange (S4)", () => {
  it("parses single ranges, suffix ranges, and rejects bad ones", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange("bytes=-50", 1000)).toEqual({ start: 950, end: 999 });
    expect(parseRange("bytes=0-9999", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange("bytes=1000-", 1000)).toBe("unsatisfiable");
    expect(parseRange("bytes=0-1,3-4", 1000)).toBeNull(); // multi-range: not supported, caller serves full
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(parseRange("items=0-1", 1000)).toBeNull();
  });
});

describe("precompress-assets (S4)", () => {
  it("writes .gz and .br next to compressible files and skips small/unrelated ones", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pd4-precomp-"));
    try {
      const assets = path.join(dir, "public", "assets");
      fs.mkdirSync(assets, { recursive: true });
      const js = "x".repeat(4096);
      fs.writeFileSync(path.join(assets, "index-aaa.js"), js);
      fs.writeFileSync(path.join(assets, "tiny.js"), "x".repeat(10)); // under MIN_BYTES
      fs.writeFileSync(path.join(assets, "logo.png"), Buffer.from([1, 2, 3])); // not compressible ext
      const files = compressibleFiles(assets);
      expect(files).toEqual(["index-aaa.js"]);
      const written = precompressFile(path.join(assets, "index-aaa.js"));
      expect(written.sort()).toEqual([".br", ".gz"]);
      expect(fs.statSync(path.join(assets, "index-aaa.js.br")).size).toBeLessThan(4096);
      // idempotent: a second run writes nothing (copies are fresh)
      expect(precompressFile(path.join(assets, "index-aaa.js"))).toEqual([]);
      const summary = precompressRun(path.join(dir, "public"), () => {});
      expect(summary).toEqual({ files: 1, written: 0 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
