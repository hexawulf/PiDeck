// S3 live channel, hub side: shared reads, cadence, limits, sessions.
import type { AddressInfo } from "node:net";
import http, { type Server } from "node:http";
import express, { Router } from "express";
import session from "express-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveTopic } from "@shared/live-topics";
import { createLiveChannel, MAX_PENDING_BYTES, MAX_STREAMS_PER_SESSION, type LiveAnswer, type LiveChannel } from "../../server/services/live-channel";

vi.mock("../../server/storage", () => ({ pool: { query: vi.fn() }, storage: {}, adminPasswordIsDefault: () => false, markAdminPasswordChanged: vi.fn() }));
import { readLocal, registerStreamRoute } from "../../server/routes/stream";

function fakeSink() {
  const events: { event: string; data: { t?: string; s?: number; b?: unknown } }[] = [];
  const sink = {
    ended: false,
    stuck: 0,
    write(chunk: string) {
      expect(sink.ended, "write after end").toBe(false);
      const m = /^event: (\w+)\ndata: (.*)\n\n$/.exec(chunk)!;
      events.push({ event: m[1], data: JSON.parse(m[2]) });
    },
    pending: () => sink.stuck,
    end: () => void (sink.ended = true),
  };
  return { sink, events, of: (topic: string) => events.filter((e) => e.data.t === topic) };
}
const ok = async () => true;
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("live channel feeds", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const open = (ch: LiveChannel, o: Partial<Parameters<LiveChannel["open"]>[1]> = {}) => {
    const f = fakeSink();
    const leave = ch.open(f.sink, { sid: "s1", host: "local", topics: ["system/info"], factor: 1, sessionOk: ok, ...o });
    return { ...f, leave };
  };

  it("a body that cannot be encoded is an error answer, not an unhandled rejection (API-002)", async () => {
    const body = { toJSON() { throw new RangeError("Maximum call stack size exceeded"); } };
    const log = vi.fn();
    const ch = createLiveChannel({ read: async () => ({ status: 200, body }), log });
    const a = open(ch);
    await settle();
    expect(a.of("system/info")[0].data).toMatchObject({ t: "system/info", s: 500 });
    expect(log).toHaveBeenCalledTimes(1);
    a.leave();
  });

  it("reads once per tick for any number of viewers, says 'same' when nothing changed, and stops without viewers", async () => {
    let v = 1;
    const read = vi.fn(async (): Promise<LiveAnswer> => ({ status: 200, body: { v } }));
    const ch = createLiveChannel({ read });
    const a = open(ch);
    const b = open(ch, { sid: "s2" });
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(a.events.map((e) => e.event)).toEqual(["ready", "update"]);
    expect(b.of("system/info")[0].data).toEqual({ t: "system/info", s: 200, b: { v: 1 } });

    await vi.advanceTimersByTimeAsync(5_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(a.events.at(-1)!.event).toBe("same");
    v = 2;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(b.events.at(-1)!.data.b).toEqual({ v: 2 });

    a.leave();
    b.leave();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(ch.stats()).toEqual({ clients: 0, feeds: 0 });
  });

  it("a Slow tab gets every fifth tick, alerts ignore the speed, and a reopened stream reuses the fresh value", async () => {
    const read = vi.fn(async (_h: string, t: LiveTopic): Promise<LiveAnswer> => ({ status: 200, body: { t, n: read.mock.calls.length } }));
    const ch = createLiveChannel({ read });
    const slow = open(ch, { factor: 5, topics: ["system/info", "alerts"] });
    const live = open(ch, { sid: "s2" });
    await vi.advanceTimersByTimeAsync(50_000);
    expect(slow.of("system/info").length).toBe(3); // 0, 25, 50 s
    expect(live.of("system/info").length).toBe(11);
    expect(slow.of("alerts").length).toBe(8); // every 7 s

    await vi.advanceTimersByTimeAsync(1_000);
    const reads = read.mock.calls.length;
    live.leave();
    const again = open(ch, { sid: "s2" });
    expect(again.of("system/info").length).toBe(1);
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it("hub topics share one feed whatever host the page shows", async () => {
    const read = vi.fn(async (): Promise<LiveAnswer> => ({ status: 200, body: [] }));
    const ch = createLiveChannel({ read });
    open(ch, { host: "pi-media", topics: ["alerts"] });
    open(ch, { sid: "s2", topics: ["alerts"] });
    await settle();
    expect(read.mock.calls).toEqual([["local", "alerts"]]);
  });

  it("backs off from an offline host, answers a new viewer at once, and one good answer wakes the rest", async () => {
    let up = false;
    const read = vi.fn(async (): Promise<LiveAnswer> => (up ? { status: 200, body: {} } : { status: 502, body: { offline: true } }));
    const ch = createLiveChannel({ read });
    const a = open(ch, { host: "pi-media", topics: ["system/info", "metrics/ram"] });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(read.mock.calls.length).toBeLessThan(24); // 90 without backoff
    const before = read.mock.calls.length;
    const b = open(ch, { sid: "s2", host: "pi-media", topics: ["system/info"] });
    await settle();
    expect(read.mock.calls.length).toBe(before + 1);
    expect(b.of("system/info")[0].data.s).toBe(502);
    up = true;
    open(ch, { sid: "s3", host: "pi-media", topics: ["metrics/cpu-freq"] });
    await vi.advanceTimersByTimeAsync(10_000); // one normal tick, not the rest of a 60 s backoff
    for (const t of ["system/info", "metrics/ram"]) expect(a.of(t).filter((e) => e.event === "update").at(-1)!.data.s, t).toBe(200);
  });

  it("a read that throws or hangs becomes an error value, not a dead feed", async () => {
    const read = vi.fn<(h: string, t: LiveTopic) => Promise<LiveAnswer>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ status: 200, body: {} });
    const ch = createLiveChannel({ read, log: () => {} });
    const a = open(ch);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(a.of("system/info").slice(0, 3).map((e) => e.data.s)).toEqual([500, 504, 200]);
  });

  it("pings, and ends the stream when the session is gone or can't be checked", async () => {
    let check: () => Promise<boolean> = ok;
    const ch = createLiveChannel({ read: async () => ({ status: 200, body: {} }) });
    const a = open(ch, { sessionOk: () => check() });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(a.events.some((e) => e.event === "ping")).toBe(true);
    expect(a.sink.ended).toBe(false);
    check = async () => { throw new Error("db down"); };
    await vi.advanceTimersByTimeAsync(25_000);
    expect(a.sink.ended).toBe(true);
  });

  it("limits streams per session, drops stuck readers, and opens none while shutting down", async () => {
    const ch = createLiveChannel({ read: async () => ({ status: 200, body: {} }) });
    const all = Array.from({ length: MAX_STREAMS_PER_SESSION }, () => open(ch));
    expect(ch.refusal("s1")?.status).toBe(429);
    expect(ch.refusal("s2")).toBeNull();
    await settle();
    all[0].sink.stuck = MAX_PENDING_BYTES + 1;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(all.map((s) => s.sink.ended)).toEqual([true, false, false, false]);
    expect(ch.refusal("s1")).toBeNull();

    const other = open(ch, { sid: "s2" });
    ch.closeSession("s1");
    expect(all.every((s) => s.sink.ended)).toBe(true);
    expect(other.sink.ended).toBe(false);
    ch.shutdown();
    expect(other.sink.ended).toBe(true);
    expect(ch.refusal("s2")?.status).toBe(503);
  });
});

describe("GET /api/stream", () => {
  let server: Server;
  let base = "";
  let live: LiveChannel;
  let store: session.MemoryStore;
  let cookie = "";

  beforeEach(async () => {
    const app = express();
    store = new session.MemoryStore();
    app.use(session({ secret: "x".repeat(32), store, resave: false, saveUninitialized: false, rolling: true, cookie: { maxAge: 86_400_000 } }));
    app.get("/login", (req, res) => {
      Object.assign(req.session, { authenticated: true, createdAt: Date.now() });
      res.json({ sid: req.sessionID });
    });
    live = createLiveChannel({ read: async (h, t) => ({ status: 200, body: { h, t } }), pingMs: 50 });
    registerStreamRoute(app, (req, res, next) => ((req.session as { authenticated?: boolean }).authenticated ? next() : void res.status(401).json({ message: "no" })), live, (id) => id === "pi-media");
    server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await fetch(`${base}/login`)).headers.get("set-cookie")!.split(";")[0];
  });
  afterEach(async () => {
    live.shutdown();
    await new Promise((r) => server.close(r));
  });
  const get = (q: string, init: RequestInit = {}) => fetch(`${base}/api/stream?${q}`, { ...init, headers: { cookie } });

  it("needs a session and refuses anything outside the topic list", async () => {
    expect((await fetch(`${base}/api/stream?topics=alerts`)).status).toBe(401);
    for (const q of ["", "topics=", "topics=auth/me", "topics=system/update", "topics=alerts,../x", "topics=constructor", "topics=alerts&speed=warp", "topics=alerts&host=a&host=b"]) {
      expect((await get(q)).status, q).toBe(400);
    }
    expect((await get("topics=alerts&host=nope")).status).toBe(404);
    const head = await get("topics=alerts", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(live.stats().clients).toBe(0);
  });

  it("streams unbuffered, uncached events and frees everything when the browser leaves", async () => {
    const ctrl = new AbortController();
    const res = await get("topics=metrics/ram&host=pi-media", { signal: ctrl.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("event: update")) text += new TextDecoder().decode((await reader.read()).value);
    expect(text).toContain('data: {"t":"metrics/ram","s":200,"b":{"h":"pi-media","t":"metrics/ram"}}');
    ctrl.abort();
    await vi.waitFor(() => expect(live.stats().clients).toBe(0));
  });

  it("never extends its session, not when it opens and not when it ends", async () => {
    const touch = vi.spyOn(store, "touch");
    const set = vi.spyOn(store, "set");
    const res = await get("topics=alerts");
    expect(res.headers.get("set-cookie")).toBeNull();
    const done = res.text();
    live.closeAll();
    await done;
    await new Promise((r) => setTimeout(r, 20));
    expect(touch).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("ends within one ping when the session disappears from the store", async () => {
    const done = (await get("topics=alerts")).text();
    store.clear();
    expect(await done).toContain("event: ready");
    expect(live.stats().clients).toBe(0);
  });

  it("shutdown ends open streams so the server can close right away", async () => {
    const agent = new http.Agent({ keepAlive: true });
    const req = http.get(`${base}/api/stream?topics=alerts`, { headers: { cookie }, agent });
    const res = await new Promise<http.IncomingMessage>((r) => req.once("response", r));
    res.resume();
    const t = Date.now();
    live.shutdown();
    await new Promise((r) => server.close(r));
    expect(Date.now() - t).toBeLessThan(500);
    agent.destroy();
    server = http.createServer().listen(0); // for afterEach
  });
});

describe("readLocal", () => {
  it("returns what the handler would have sent", async () => {
    const r = Router();
    r.get("/api/a", (_q, res) => void res.json({ a: 1 }));
    r.get("/api/b", async (_q, res) => void res.status(500).json({ message: "x" }));
    r.get("/api/c", async () => { throw new Error("boom"); });
    expect(await readLocal(r, "/api/a")).toEqual({ status: 200, body: { a: 1 } });
    expect(await readLocal(r, "/api/b")).toEqual({ status: 500, body: { message: "x" } });
    expect((await readLocal(r, "/api/none")).status).toBe(404);
    await expect(readLocal(r, "/api/c")).rejects.toThrow("boom");
  });
});
