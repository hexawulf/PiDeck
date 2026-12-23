// HTTP pipelining must not leave files open (API-004).
import type { AddressInfo } from "node:net";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveStatic } from "../../server/static";

let dir = "";
let server: http.Server;
let port = 0;
beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pideck-pipeline-")));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "assets", "big.js"), "x".repeat(4 * 1024 * 1024));
  fs.writeFileSync(path.join(dir, "big.txt"), "y".repeat(4 * 1024 * 1024));
  const app = express();
  serveStatic(app, dir);
  app.get("/n/:n", (req, res) => void setTimeout(() => res.send(`<${req.params.n}>`), 5));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

const get = (p: string) => `GET ${p} HTTP/1.1\r\nHost: x\r\n\r\n`;
const openFiles = () => fs.readdirSync("/proc/self/fd").filter((fd) => {
  try { return fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(dir); } catch { return false; }
}).length;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!fs.existsSync("/proc/self/fd"))("pipelined requests (API-004)", () => {
  it.each(["/assets/big.js", "/big.txt"])("closes every file of %s when the client hangs up", async (url) => {
    for (let i = 0; i < 10; i++) {
      const s = net.connect(port, "127.0.0.1");
      s.on("error", () => {});
      s.pause();
      s.write(get(url).repeat(12));
      await wait(30);
      expect(openFiles()).toBeLessThanOrEqual(1);
      s.destroy();
    }
    await wait(200);
    expect(openFiles()).toBe(0);
  });

  it("answers a short pipeline in order, and cuts a long one", async () => {
    const read = (count: number) => new Promise<string>((resolve) => {
      let out = "";
      const s = net.connect(port, "127.0.0.1");
      s.on("error", () => {});
      s.on("close", () => resolve(out));
      s.on("data", (d) => { out += d.toString(); if (out.includes(`<${count - 1}>`)) s.destroy(); });
      s.write(Array.from({ length: count }, (_, i) => get(`/n/${i}`)).join(""));
    });
    expect((await read(10)).match(/<\d+>/g)).toEqual(Array.from({ length: 10 }, (_, i) => `<${i}>`));
    expect(await read(200)).not.toContain("<199>");
  });
});
