// GET /api/hostlogs on real files: ids, redaction across lines, truncation (4.0.4).
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ dir: "" }));
type Item = { id: string; name: string; path: string };
let server: http.Server;
let base = "";
let items: Item[] = [];
let validId: RegExp;

const LONG = `${"long-name-".repeat(14)}x.log`;
beforeAll(async () => {
  env.dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pideck-hostlogs-")));
  const write = (name: string, text: string) => fs.writeFileSync(path.join(env.dir, name), text);
  write("app-1.log", "dash\n");
  write("app_1.log", "underscore\n");
  write("app.1.log", "dot\n");
  write("plain-name.log", "plain\n");
  write(LONG, "long name\n");
  write("big.log", `NEEDLE\n${Array.from({ length: 1999 }, (_, i) => `line ${i}`).join("\n")}\n`);
  write("exact.log", "one\ntwo\nthree\n");
  write("wide.log", `${"w".repeat(9000)}\n`);
  write("key.log", "before\n-----BEGIN PRIVATE KEY-----\nFAKEKEYBODYAAAA1111\nFAKEshort=\n-----END PRIVATE KEY-----\nafter\n");
  write("colour.log", "\u001b[32mtoken\u001b[0m=fakevalue123\n\u001b[31mERROR\u001b[0m boom\n");
  const rotated = Array.from({ length: 6000 }, (_, i) => `old ${i + 1} token=fakevalue${i}`).join("\n");
  for (const name of ["app.log.2.gz", "app.log.20261206.gz", "app__2026-12-06_00-00-00.log.gz"]) fs.writeFileSync(path.join(env.dir, name), zlib.gzipSync(rotated));
  fs.writeFileSync(path.join(env.dir, "broken.log.gz"), "this was never packed");
  // Damaged only near its end: the download has begun by then.
  const long = zlib.gzipSync(Array.from({ length: 200_000 }, (_, i) => `${i} ${Math.sin(i)}`).join("\n"));
  fs.writeFileSync(path.join(env.dir, "late.log.gz"), long.subarray(0, long.length - 1000));
  write("notes.gz", "not a log");
  write("huge.log", "a line of a large log\n".repeat(2_000_000));
  fs.symlinkSync("/etc/hostname", path.join(env.dir, "link.log"));
  fs.symlinkSync("/etc/hostname", path.join(env.dir, "link.log.1.gz"));
  vi.stubEnv("PIDECK_LOGS_DIR", env.dir);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const mod = await import("../../server/routes/hostLogs");
  validId = mod.LOG_ID_RE;
  server = http.createServer(express().use("/logs", mod.default)).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/logs`;
  items = ((await (await fetch(base)).json()) as Item[]).filter((l) => l.path.startsWith(env.dir));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await new Promise((r) => server.close(r));
  fs.rmSync(env.dir, { recursive: true, force: true });
});
const read = async (name: string, query = "") => {
  const res = await fetch(`${base}/${items.find((l) => l.name === name)!.id}${query}`);
  return { status: res.status, text: await res.text(), truncated: res.headers.get("x-pideck-truncated"), redacted: res.headers.get("x-pideck-redacted") };
};

describe("log ids", () => {
  it("every file has its own valid id and opens its own content", async () => {
    expect(new Set(items.map((l) => l.id)).size).toBe(items.length);
    for (const l of items) expect(l.id).toMatch(validId);
    expect((await read("app-1.log")).text).toBe("dash");
    expect((await read("app_1.log")).text).toBe("underscore");
    expect((await read("app.1.log")).text).toBe("dot");
    expect((await read(LONG)).text).toBe("long name");
  });
  it("a file without a collision keeps the id that pins and links already use", () => {
    expect(items.find((l) => l.name === "plain-name.log")!.id).toBe("home_plain_name_log");
    expect(items.filter((l) => l.id === "home_app_1_log")).toHaveLength(1);
  });
});

describe("redaction", () => {
  it("hides the body of a private key, not only its first line", async () => {
    const r = await read("key.log");
    expect(r.text).not.toMatch(/FAKE/);
    expect(r.text.split("\n")[0]).toBe("before");
    expect(r.text.split("\n").at(-1)).toBe("after");
    expect(Number(r.redacted)).toBeGreaterThan(0);
  });
  it("a filter can't find the key body either", async () => {
    expect((await read("key.log", "?grep=FAKEKEY")).text).toBe("");
  });
  it("colour codes don't hide a secret, and aren't sent", async () => {
    expect((await read("colour.log")).text).toBe("token=[REDACTED]\nERROR boom");
  });
});

describe("truncation", () => {
  it("says so when the file has older lines, also when a filter finds nothing", async () => {
    expect(await read("big.log", "?tail=100")).toMatchObject({ truncated: "1" });
    expect(await read("big.log", "?tail=100&grep=NEEDLE")).toMatchObject({ text: "", truncated: "1" });
  });
  it("is off when the whole file was read", async () => {
    expect(await read("exact.log", "?tail=3")).toMatchObject({ text: "one\ntwo\nthree", truncated: "0" });
    expect(await read("big.log", "?tail=2000&grep=NEEDLE")).toMatchObject({ text: "NEEDLE", truncated: "0" });
  });
});

const id = (name: string) => items.find((l) => l.name === name)!.id;

describe("packed logs", () => {
  it("are listed with their rotation number or date; other .gz files and symlinks are not", () => {
    const gz = items.filter((l) => (l as { gz?: boolean }).gz).map((l) => l.name).sort();
    expect(gz).toEqual(["app.log.2.gz", "app.log.20261206.gz", "app__2026-12-06_00-00-00.log.gz", "broken.log.gz", "late.log.gz"]);
    expect(items.filter((l) => l.name.startsWith("app.log.")).map((l) => (l as Item & { label: string }).label).sort()).toEqual(["App (2)", "App (20261206)"]);
    expect(items.some((l) => /link|notes/.test(l.name))).toBe(false);
  });
  it("open at their end, redacted and filtered", async () => {
    const r = await read("app.log.2.gz", "?tail=2");
    expect(r).toMatchObject({ status: 200, text: "old 5999 token=[REDACTED]\nold 6000 token=[REDACTED]", truncated: "1", redacted: "2" });
    expect((await read("app.log.2.gz", "?tail=5000&grep=fakevalue")).text).toBe("");
    expect((await read("broken.log.gz")).status).toBe(422);
  });
});

describe("GET /:id/download", () => {
  const download = (name: string) => fetch(`${base}/${id(name)}/download`);
  it("sends the whole file, redacted, under its own name", async () => {
    const res = await download("app.log.20261206.gz");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="app.log.20261206"');
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const lines = (await res.text()).split("\n");
    expect(lines).toHaveLength(6001);
    expect(lines[0]).toBe("old 1 token=[REDACTED]");
    expect(lines.join("\n")).not.toContain("fakevalue");
    expect(await (await download("key.log")).text()).not.toMatch(/FAKE/);
  });
  it("a damaged file is an error, not a short file: before the first byte with a message, later as a broken connection", async () => {
    const res = await download("broken.log.gz");
    expect(res.status).toBe(422);
    expect(((await res.json()) as { message: string }).message).toMatch(/damaged/);
    const late = await download("late.log.gz");
    expect(late.status).toBe(200);
    await expect(late.text()).rejects.toThrow();
  });
  it("only ids from the list, never a path", async () => {
    for (const bad of ["nope", "..%2F..%2Fetc%2Fpasswd", "%2Fetc%2Fpasswd", "home_link_log"]) {
      expect((await fetch(`${base}/${bad}/download`)).status, bad).toBe(404);
      expect((await fetch(`${base}/${bad}/search?q=a`)).status, bad).toBe(404);
    }
  });
  it("at most two at once, and a browser that leaves gives its place back", async () => {
    const ctrls = [new AbortController(), new AbortController()];
    const open = await Promise.all(ctrls.map((c) => fetch(`${base}/${id("huge.log")}/download`, { signal: c.signal })));
    expect(open.map((r) => r.status)).toEqual([200, 200]); // nobody reads the bodies: both wait
    const third = await download("exact.log");
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("10");
    expect((await fetch(`${base}/${id("exact.log")}/search?q=one`)).status).toBe(429);
    expect((await read("exact.log")).status).toBe(200); // the end of a plain log is always available
    for (const c of ctrls) c.abort();
    await vi.waitFor(async () => expect((await download("exact.log")).status).toBe(200), { timeout: 3000 });
  });
  it("a browser that is gone before the read begins takes no place", async () => {
    const late = http.createServer(express().use((_req, _res, next) => void setTimeout(next, 100)).use("/logs", (await import("../../server/routes/hostLogs")).default)).listen(0, "127.0.0.1");
    await new Promise((r) => late.once("listening", r));
    const { port } = late.address() as AddressInfo;
    for (let i = 0; i < 2; i++) {
      const socket = net.connect(port, "127.0.0.1", () => socket.write(`GET /logs/${id("huge.log")}/search?q=nothing HTTP/1.1\r\nhost: x\r\n\r\n`));
      setTimeout(() => socket.destroy(), 40);
    }
    await new Promise((r) => setTimeout(r, 160)); // both would be reading now, for a second or more
    expect((await download("exact.log")).status).toBe(200);
    late.close();
  });
  it("HEAD reads nothing", async () => {
    const res = await fetch(`${base}/${id("huge.log")}/download`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("huge.log");
  });
});

describe("GET /:id/search", () => {
  const search = (name: string, q: string) => fetch(`${base}/${id(name)}/search?q=${encodeURIComponent(q)}`);
  it("finds lines the end of the log doesn't show, with their number", async () => {
    expect(await (await search("app.log.2.gz", "/^old 17 /")).json()).toEqual({ matches: [{ line: 17, text: "old 17 token=[REDACTED]" }], more: false, scanned: 6000, stopped: null });
    expect(await (await search("app.log.2.gz", "/^old \\d{4} /")).json()).toMatchObject({ more: true });
  });
  it("part of a secret finds nothing, and isn't logged", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const q of ["fakevalue1", "FAKEKEY"]) for (const name of ["app.log.2.gz", "key.log"]) expect(await (await search(name, q)).json()).toMatchObject({ matches: [] });
    const logged = log.mock.calls.flat().join("\n");
    expect(logged).toContain("[audit] local-log action=search id=home_app_log_2_gz user=? ip=");
    expect(logged).not.toMatch(/fakevalue|FAKEKEY/);
  });
  it("a bad pattern is a 400 with a reason", async () => {
    for (const q of ["", "/(a+)+$/", "/foo(/", "x".repeat(201)]) expect((await search("exact.log", q)).status, q).toBe(400);
  });
});
