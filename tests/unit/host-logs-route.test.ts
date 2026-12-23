// GET /api/hostlogs on real files: ids, redaction across lines, truncation (4.0.4).
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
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
