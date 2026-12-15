// S4: precompressed /assets serving — encoding negotiation, Range parsing,
// and the build-time precompress script.
import express from "express";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseRange, pickEncoding, serveStatic } from "../../server/static";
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

describe("/assets handler under bad conditions (S4)", () => {
  let dir: string;
  let server: http.Server;
  let port: number;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-static-"));
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "index.html"), "<p>page</p>");
    fs.writeFileSync(path.join(dir, "assets", "big.js"), Buffer.alloc(20_000_000, 97));
    const app = express();
    serveStatic(app, dir);
    server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const get = (urlPath: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: urlPath, headers: { "accept-encoding": "br" }, timeout: 3000 }, (res) => {
          res.resume();
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
        })
        .on("timeout", function (this: http.ClientRequest) { this.destroy(new Error("no answer")); })
        .on("error", reject);
    });

  it.skipIf(!fs.existsSync("/proc/self/fd"))("closes the file when the client aborts the download", async () => {
    const openFiles = () =>
      fs.readdirSync("/proc/self/fd").filter((fd) => {
        try {
          return fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(dir);
        } catch {
          return false;
        }
      }).length;
    for (let i = 0; i < 10; i++) {
      await new Promise<void>((resolve) => {
        const c = net.connect(port, "127.0.0.1", () => c.write("GET /assets/big.js HTTP/1.1\r\nHost: x\r\n\r\n"));
        c.once("data", () => { c.destroy(); resolve(); });
      });
    }
    await expect.poll(openFiles, { timeout: 3000 }).toBe(0);
  });

  it("answers 404 to a malformed escape", async () => {
    expect((await get("/assets/%E0%A4%A")).status).toBe(404);
  });

  it.skipIf(process.getuid?.() === 0)("an unreadable file is an uncached 404, not a crash", async () => {
    const file = path.join(dir, "assets", "locked.js");
    fs.writeFileSync(file, "x");
    fs.chmodSync(file, 0);
    const res = await get("/assets/locked.js");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBeUndefined();
    expect((await get("/assets/big.js")).status).toBe(200); // still serving
  });
});
