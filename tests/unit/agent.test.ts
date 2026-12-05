import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Agent mode must never touch the database: importing ./storage fails this
// file outright, and any Pool / postgres client / getDb() call is recorded.
const touched = vi.hoisted(() => ({ pgPool: 0, postgres: 0, getDb: 0 }));
vi.mock("../../server/storage", () => {
  throw new Error("agent mode imported server/storage");
});
vi.mock("pg", () => ({ default: { Pool: vi.fn(() => { touched.pgPool++; }) }, Pool: vi.fn(() => { touched.pgPool++; }) }));
vi.mock("postgres", () => ({ default: vi.fn(() => { touched.postgres++; }) }));
vi.mock("../../server/db", () => ({ getDb: () => { touched.getDb++; throw new Error("agent touched the DB"); } }));

import { createAgentApp } from "../../server/agent";
import { agentAllows, agentPathFromHubUrl, AGENT_PATHS } from "../../server/agent-api";
import { bearerToken, createFailureLimiter, sha256Hex, tokenMatches } from "../../server/middleware/agentAuth";
import { agentConfig } from "../../server/config";
import { PIDECK_VERSION } from "../../server/version";
import { isRawCounters } from "../../server/services/counters";
import { createHostHub } from "../../server/hosts";
import { createAlertManager, memoryAlertStore } from "../../server/services/alerts";
import { createSampleTick } from "../../server/services/sampler";
import type { HistoryPoint } from "../../server/services/history";

const TOKEN = "t".repeat(20) + "-agent-test-token";
const HASH = sha256Hex(TOKEN);

let server: Server;
let base = "";
beforeAll(async () => {
  const app = createAgentApp({ tokenSha256: HASH, limiter: createFailureLimiter({ max: 5 }) });
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

const get = (path: string, token: string | null = TOKEN, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } });

describe("agent token", () => {
  it("hashes and compares in constant time", () => {
    expect(HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenMatches(HASH, TOKEN)).toBe(true);
    expect(tokenMatches(HASH, TOKEN + "x")).toBe(false);
    expect(tokenMatches(HASH, "")).toBe(false);
    expect(tokenMatches(HASH, null)).toBe(false);
    expect(tokenMatches("not-a-hash", TOKEN)).toBe(false);
    expect(tokenMatches(HASH.toUpperCase(), TOKEN)).toBe(false); // only lower-case hex is valid config
  });
  it("reads only a well-formed Bearer header", () => {
    expect(bearerToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
    for (const h of [undefined, "", "Bearer", "Bearer ", "bearer x", `Basic ${TOKEN}`, "Bearer a b", "Bearer é"]) {
      expect(bearerToken(h)).toBeNull();
    }
  });
  it("refuses to start without a valid hash", () => {
    expect(agentConfig({})).toHaveProperty("error");
    expect(agentConfig({ PIDECK_AGENT_TOKEN_SHA256: "abc" })).toHaveProperty("error");
    expect(agentConfig({ PIDECK_AGENT_TOKEN_SHA256: HASH })).toEqual({ port: 5016, bind: "127.0.0.1", tokenSha256: HASH });
    expect(agentConfig({ PIDECK_AGENT_TOKEN_SHA256: HASH, PIDECK_AGENT_PORT: "0" })).toHaveProperty("error");
    expect(agentConfig({ PIDECK_AGENT_TOKEN_SHA256: HASH, PIDECK_AGENT_BIND: "1.2.3.4; rm" })).toHaveProperty("error");
    expect(agentConfig({ PIDECK_AGENT_TOKEN_SHA256: HASH, PIDECK_AGENT_BIND: "192.0.2.20", PIDECK_AGENT_PORT: "6000" }))
      .toEqual({ port: 6000, bind: "192.0.2.20", tokenSha256: HASH });
  });
});

describe("agent HTTP", () => {
  it("401 with no detail without a token or with a wrong one", async () => {
    for (const tok of [null, "wrong-token-but-long-enough"]) {
      const res = await get("/api/agent/info", tok);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ message: "Unauthorized" });
    }
  });
  it("hides which paths exist from unauthenticated callers", async () => {
    expect((await get("/api/nothing-here", null)).status).toBe(401);
  });
  it("answers /api/agent/info with version, hostname, capabilities", async () => {
    const res = await get("/api/agent/info");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.version).toBe(PIDECK_VERSION);
    expect(body.protocolVersion).toBe(1);
    expect(body.platform).toMatchObject({ os: expect.any(String), kernel: expect.any(String), architecture: expect.any(String) });
    expect(typeof body.hostname).toBe("string");
    expect(body.capabilities).toMatchObject({ read: true, actions: false, logs: false });
  });
  it("advertises capabilities.sample (2.5 agents feed the hub's history)", async () => {
    expect((await (await get("/api/agent/info")).json()).capabilities.sample).toBe(true);
  });
  it("/api/agent/sample: token-protected, returns raw counters only", async () => {
    expect((await get("/api/agent/sample", null)).status).toBe(401);
    expect((await get("/api/agent/sample", "wrong-token-but-long-enough")).status).toBe(401);
    const res = await get("/api/agent/sample");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(isRawCounters(body)).toBe(true);
    // "services" (2.8) only where systemd runs.
    expect(Object.keys(body).filter((k) => k !== "services").sort()).toEqual(["bootId", "cpu", "disk", "diskUsage", "hostname", "memory", "net", "sampledAt", "temperature"]);
    expect((await get("/api/agent/sample", TOKEN, { method: "POST" })).status).toBe(404);
  });
  it("/api/services (2.8): token-protected, read-only, capabilities.services", async () => {
    expect((await get("/api/services", null)).status).toBe(401);
    const res = await get("/api/services");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("available");
    expect(Array.isArray(body.services) && Array.isArray(body.failedOnly) && Array.isArray(body.warnings)).toBe(true);
    expect((await get("/api/services", TOKEN, { method: "POST" })).status).toBe(404);
    expect((await get("/api/services?unit=nginx")).status).toBe(200); // query ignored: nothing is taken from the request
    expect((await (await get("/api/agent/info")).json()).capabilities.services).toBe(true);
  });
  it("serves an allowlisted metric with the hub's handler", async () => {
    const res = await get("/api/metrics/ram");
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("total");
  });
  it("404s everything else: POST, other routes, static files, login", async () => {
    const cases: [string, string][] = [
      ["POST", "/api/metrics/ram"], ["POST", "/api/system/update"], ["POST", "/api/docker/containers/x/restart"],
      ["POST", "/api/auth/login"], ["GET", "/api/auth/me"], ["GET", "/api/system/history"], ["GET", "/api/system/alerts"],
      ["GET", "/api/hostlogs"], ["GET", "/api/cron/jobs"], ["GET", "/"], ["GET", "/index.html"], ["GET", "/healthz"],
      ["DELETE", "/api/metrics/ram"], ["GET", "/api/metrics/ram/../../auth/me"],
    ];
    for (const [method, path] of cases) {
      const res = await get(path, TOKEN, { method });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });
  it("sets no cookies and no session", async () => {
    const res = await get("/api/agent/info");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-powered-by")).toBeNull();
  });
  it("never touched the database or imported storage", () => {
    expect(touched).toEqual({ pgPool: 0, postgres: 0, getDb: 0 });
  });
  it("rate-limits failed attempts per address; a correct token still gets through and clears it", async () => {
    for (let i = 0; i < 6; i++) await get("/api/agent/info", "wrong-token-but-long-enough");
    const blocked = await get("/api/agent/info", "wrong-token-but-long-enough");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    // hub fixed its token: not locked out
    expect((await get("/api/agent/info")).status).toBe(200);
    // …and the count was cleared: a new wrong attempt is a plain 401 again
    expect((await get("/api/agent/info", "wrong-token-but-long-enough")).status).toBe(401);
  });
});

describe("failure limiter", () => {
  it("blocks after max failures and forgets after the window", () => {
    let t = 0;
    const l = createFailureLimiter({ max: 3, windowMs: 1000, now: () => t });
    l.fail("a"); l.fail("a");
    expect(l.blocked("a")).toBe(false);
    l.fail("a");
    expect(l.blocked("a")).toBe(true);
    expect(l.blocked("b")).toBe(false);
    t = 1001;
    expect(l.blocked("a")).toBe(false);
  });
  it("reset() clears an address", () => {
    const l = createFailureLimiter({ max: 1 });
    l.fail("a");
    expect(l.blocked("a")).toBe(true);
    l.reset("a");
    expect(l.blocked("a")).toBe(false);
  });
  it("evicts oldest/expired entries instead of clearing all blocked IPs on overflow (AUTHN-008)", () => {
    let t = 0;
    const l = createFailureLimiter({ max: 2, windowMs: 1000, maxEntries: 3, now: () => t });
    l.fail("expired");
    t = 500;
    l.fail("attacker");
    l.fail("attacker");
    expect(l.blocked("attacker")).toBe(true);
    l.fail("other");
    // Adding a 4th IP at t=1100 prunes the expired entry without losing "attacker"
    t = 1100;
    l.fail("new-ip");
    expect(l.blocked("attacker")).toBe(true);
    expect(l.size()).toBe(3);

    // Refresh "attacker", then overflow with another IP: oldest ("other") is evicted, "attacker" stays blocked
    l.fail("attacker");
    l.fail("overflow-ip");
    expect(l.size()).toBe(3);
    expect(l.blocked("attacker")).toBe(true);
    expect(l.blocked("other")).toBe(false);
  });
});

describe("allowlist and hub path normalisation", () => {
  it("allows exactly the plan's GET paths", () => {
    expect(AGENT_PATHS).toContain("/api/metrics/firewall-status");
    expect(agentAllows("GET", "/api/agent/sample")).toBe(true);
    expect(agentAllows("POST", "/api/agent/sample")).toBe(false);
    expect(agentAllows("GET", "/api/metrics/ram")).toBe(true);
    expect(agentAllows("POST", "/api/metrics/ram")).toBe(false);
    expect(agentAllows("HEAD", "/api/metrics/ram")).toBe(false);
    expect(agentAllows("GET", "/api/metrics/ram/")).toBe(false);
    expect(agentAllows("GET", "/api/system/history")).toBe(false);
  });
  it("maps hub URLs to agent paths", () => {
    expect(agentPathFromHubUrl("/api/hosts/pi-media/metrics/ram", "pi-media")).toBe("/api/metrics/ram");
    expect(agentPathFromHubUrl("/api/hosts/pi-media/metrics/ram/", "pi-media")).toBe("/api/metrics/ram");
    expect(agentPathFromHubUrl("/api/hosts/pi-media/agent/info", "pi-media")).toBe("/api/agent/info");
    expect(agentPathFromHubUrl("/api/hosts/pi-media/docker/containers", "pi-media")).toBe("/api/docker/containers");
  });
  it.each([
    "/api/hosts/pi-media/metrics/../auth/me",
    "/api/hosts/pi-media/metrics/%2e%2e/auth/me",
    "/api/hosts/pi-media/metrics%2Fram",
    "/api/hosts/pi-media/metrics/%72am",
    "/api/hosts/pi-media//metrics/ram",
    "/api/hosts/pi-media/metrics//ram",
    "/api/hosts/pi-media/metrics\\ram",
    "/api/hosts/pi-media/metrics/ram?x=1",
    "/api/hosts/pi-media/metrics/ram#x",
    "/api/hosts/pi-media/metrics/ram;x",
    "/api/hosts/pi-media/METRICS/RAM",
    "/api/hosts/pi-media/metrics/ram/.",
    "/api/hosts/pi-media/system/history",
    "/api/hosts/pi-media/system/update",
    "/api/hosts/pi-media/auth/login",
    "/api/hosts/pi-media/",
    "/api/hosts/pi-media",
    "/api/hosts/other/metrics/ram",
  ])("rejects %s", (url) => {
    expect(agentPathFromHubUrl(url, "pi-media")).toBeNull();
  });
  it("rejects a bad host id", () => {
    expect(agentPathFromHubUrl("/api/hosts/../metrics/ram", "..")).toBeNull();
    expect(agentPathFromHubUrl("/api/hosts/PIAPPS2/metrics/ram", "PIAPPS2")).toBeNull();
  });
});

describe("hub sampler against a real agent", () => {
  it("two ticks → one history row for the agent, rates from its raw counters", async () => {
    let clock = Date.now();
    const hostHub = createHostHub({ hosts: [{ id: "real", label: "Real", url: base, token: TOKEN }], now: () => clock, cacheMs: 0 });
    const rows: HistoryPoint[] = [];
    const tick = createSampleTick({
      runtime: { hostHub, alerts: createAlertManager({ store: memoryAlertStore() }), lastSample: new Map(), historyHours: 24, offlineMinutes: 5 },
      history: { insert: async (p) => void rows.push(...p), prune: async () => {}, latestPerHost: async () => new Map() },
      readLocal: async () => { throw new Error("local not under test"); },
      withLock: async (fn) => (await fn(), true),
      isReady: () => true,
      now: () => clock,
      logger: { info() {}, warn() {}, error() {} },
    });
    await tick();
    await new Promise((r) => setTimeout(r, 1100)); // counters need time to move forward
    clock += 60_000;
    await tick();
    const mine = rows.filter((r) => r.hostId === "real");
    expect(mine).toHaveLength(1);
    expect(mine[0].cpuUsage).toBeGreaterThanOrEqual(0);
    expect(mine[0].cpuUsage).toBeLessThanOrEqual(100);
    expect(mine[0].networkRx).toBeGreaterThanOrEqual(0);
  });
});
