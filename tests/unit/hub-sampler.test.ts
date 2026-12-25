// The hub sampler for every host (docs/plans/multi-host-h2.md): one row per
// host per minute, per-host alerts incl. offline, restarts, slow hosts.
import { describe, expect, it, vi } from "vitest";

vi.mock("../../server/db", () => ({ getDb: () => { throw new Error("no DB in this test"); } }));

import { createHostHub } from "../../server/hosts";
import { createAlertManager, memoryAlertStore, type Alert } from "../../server/services/alerts";
import type { RawCounters } from "../../server/services/counters";
import type { HistoryPoint } from "../../server/services/history";
import { createSampleTick } from "../../server/services/sampler";
import type { LastSample } from "../../server/runtime";
import type { CompactService } from "../../server/services/systemd";

const TOKEN = "0123456789abcdef0123456789abcdef";
const MIN = 60_000;
const T0 = Date.parse("2026-09-29T00:00:00Z");

const counters = (n: number, over: Partial<RawCounters> = {}): RawCounters => ({
  sampledAt: new Date(T0 + n * MIN).toISOString(),
  bootId: "boot",
  hostname: "h",
  cpu: { total: 100_000 + n * 6000, idle: 80_000 + n * 4500 }, // 25 % busy
  disk: { readSectors: n * 7200, writeSectors: n * 14400 }, // 60 / 120 KB/s
  net: { rxBytes: n * 61440, txBytes: n * 12288 }, // 1 / 0.2 KB/s
  memory: { totalMb: 8000, usedMb: 2000, percentage: 25 },
  temperature: 50,
  diskUsage: 40,
  ...over,
});

type Fleet = Record<string, "good" | "old" | "badtoken" | "down" | "slow" | "sluggish">;

function setup(fleet: Fleet, { offlineMinutes = 5, store = memoryAlertStore(), latest = new Map<string, HistoryPoint>(), agentTimeoutMs = 40, timeouts = {} as Record<string, number>, workstations = [] as string[], latestHours = new Map<string, Date>(), pushAlertState = undefined as ((open: Alert[], labelOf: (id: string) => string) => Promise<unknown>) | undefined } = {}) {
  let clock = T0;
  let tickNo = 0;
  const agentTemp: Record<string, number> = {};
  const localDisk = { value: 40 };
  const agentBoot: Record<string, string> = {};
  const agentServices: Record<string, CompactService[] | undefined> = {};
  const withSvc = (host: string) => (agentServices[host] ? { services: agentServices[host] } : {});
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const host = new URL(url).hostname;
    const kind = fleet[host];
    if (kind === "down") throw new TypeError("connect ECONNREFUSED");
    if (kind === "slow") return new Promise<Response>((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))));
    if (kind === "sluggish" && url.endsWith("/api/agent/sample")) await new Promise((r) => setTimeout(r, 100)); // e.g. a NAS during a Plex scan
    if (kind === "badtoken") return new Response('{"message":"Unauthorized"}', { status: 401 });
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
    if (url.endsWith("/api/agent/info")) {
      return json({ version: kind === "old" ? "2.4.0" : "2.5.0", hostname: host, capabilities: kind === "old" ? { read: true } : { read: true, sample: true } });
    }
    if (url.endsWith("/api/agent/sample")) {
      return json(counters(tickNo, { temperature: agentTemp[host] ?? 50, bootId: agentBoot[host] ?? "boot", ...withSvc(host) }));
    }
    return new Response("", { status: 404 });
  });
  const hosts = Object.keys(fleet).map((id) => ({ id, label: id.toUpperCase(), url: `http://${id}:5016`, token: TOKEN, ...(timeouts[id] ? { timeoutMs: timeouts[id] } : {}), ...(workstations.includes(id) ? { workstation: true } : {}) }));
  const hostHub = createHostHub({ hosts, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => clock, infoTimeoutMs: agentTimeoutMs, sampleTimeoutMs: agentTimeoutMs, cacheMs: 0 });
  const alerts = createAlertManager({ store, now: () => new Date(clock) });
  const rows: HistoryPoint[] = [];
  const history = {
    insert: vi.fn(async (p: HistoryPoint[]) => void rows.push(...p)),
    prune: vi.fn(async (_cutoff: string) => {}),
    latestPerHost: vi.fn(async () => latest),
  };
  const lastSample = new Map<string, LastSample>();
  const lastServices = new Map<string, CompactService[]>();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const lock = { held: true };
  const tick = createSampleTick({
    runtime: { hostHub, alerts, lastSample, historyHours: 24, offlineMinutes, serviceMinutes: 3, lastServices },
    history,
    rollups: { rollupSince: async () => {}, backfill: async () => {}, prune: async () => {}, latestHours: async () => latestHours },
    readLocal: async () => counters(tickNo, { temperature: agentTemp.local ?? 45, diskUsage: localDisk.value, ...withSvc("local") }),
    withLock: async (fn) => (lock.held ? (await fn(), true) : false),
    isReady: () => true,
    now: () => clock,
    logger,
    hostTimeoutMs: 60,
    tickBudgetMs: 200,
    ...(pushAlertState ? { pushAlertState } : {}),
  });
  const run = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      try {
        await tick();
      } finally {
        tickNo++;
        clock += MIN;
      }
    }
  };
  const advance = (ms: number) => void (clock += ms);
  return { run, advance, tick, rows, history, alerts, store, hostHub, lastSample, lastServices, logger, lock, agentTemp, localDisk, agentBoot, agentServices, fetchImpl, clock: () => clock };
}

const open = (s: { store: { rows: Alert[] } }, type?: string) => s.store.rows.filter((a) => !a.resolvedAt && (!type || a.type === type));

describe("hub sampler: history for every host", () => {
  it("writes one row per reachable host per minute, from the second tick on", async () => {
    const s = setup({ good: "good" });
    await s.run(1);
    expect(s.rows).toEqual([]); // first counters only
    await s.run(2);
    expect(s.rows.map((r) => r.hostId)).toEqual(["local", "good", "local", "good"]);
    expect(s.rows[0]).toMatchObject({ cpuUsage: 25, diskReadSpeed: 60, diskWriteSpeed: 120, networkRx: 1, memoryUsage: 25 });
    expect(s.rows[0].timestamp).toMatch(/Z$/); // UTC ISO, never local time
    expect(s.lastSample.get("good")).toMatchObject({ cpu: 25, diskUsage: 40 });
    expect(s.history.prune).toHaveBeenLastCalledWith(new Date(s.clock() - MIN - 24 * 3_600_000).toISOString());
  });

  it("an agent < 2.5 is skipped (history unsupported), never sampled, and not offline", async () => {
    const s = setup({ old: "old" }, { offlineMinutes: 1 });
    await s.run(4);
    expect(s.rows.every((r) => r.hostId === "local")).toBe(true);
    expect(s.fetchImpl.mock.calls.some(([u]) => String(u).endsWith("/api/agent/sample"))).toBe(false);
    expect((await s.hostHub.list()).find((h) => h.id === "old")).toMatchObject({ status: "online", history: "unsupported" });
    expect(open(s)).toEqual([]);
  });

  it("a wrong token is not offline: no rows, no offline alert, however long", async () => {
    const s = setup({ badtoken: "badtoken" }, { offlineMinutes: 1 });
    await s.run(10);
    expect(s.rows.some((r) => r.hostId === "badtoken")).toBe(false);
    expect(open(s, "offline")).toEqual([]);
    expect((await s.hostHub.list()).find((h) => h.id === "badtoken")?.status).toBe("auth-error");
  });

  it("drops the interval when an agent reboots (boot id changes)", async () => {
    const s = setup({ good: "good" });
    await s.run(2);
    s.agentBoot.good = "boot-2";
    await s.run(1);
    await s.run(1);
    expect(s.rows.filter((r) => r.hostId === "good")).toHaveLength(2); // tick 2 and 4, not 3
  });

  it("one slow host never delays the others; it is logged as skipped", async () => {
    // The agent's own timeouts are longer than the sampler's per-host budget,
    // so the sampler gives up first ("timeout", not "offline").
    const s = setup({ good: "good", slow: "slow" }, { agentTimeoutMs: 500 });
    const started = Date.now();
    await s.run(2);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(s.rows.map((r) => r.hostId)).toEqual(["local", "good"]);
    expect(s.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/skipped .*: slow/));
  });

  it("PIDECK_HOST_TIMEOUT_<ID> gives one slow host more time (2.6.1)", async () => {
    // 100 ms answers: over the default per-host budget (60 ms here), under its own 150 ms.
    const without = setup({ good: "good", nas: "sluggish" }, { agentTimeoutMs: 500 });
    await without.run(2);
    expect(without.rows.map((r) => r.hostId)).toEqual(["local", "good"]);
    expect(without.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/skipped .*: nas \(0\.06 s\)/));
    const withIt = setup({ good: "good", nas: "sluggish" }, { agentTimeoutMs: 40, timeouts: { nas: 150 } });
    await withIt.run(2);
    expect(withIt.rows.map((r) => r.hostId).sort()).toEqual(["good", "local", "nas"]);
    expect(withIt.logger.warn).not.toHaveBeenCalledWith(expect.stringMatching(/skipped/));
  });

  it("no lock → no writes and no alert changes (another instance does them)", async () => {
    const s = setup({ good: "good" });
    s.lock.held = false;
    s.agentTemp.good = 90;
    await s.run(3);
    expect(s.history.insert).not.toHaveBeenCalled();
    expect(s.store.rows).toEqual([]);
  });
});

describe("hub sampler: alerts per host", () => {
  it("one host whose data the database refuses does not stop the others' history and alerts (API-003)", async () => {
    const s = setup({ evil: "good", nas: "down" }, { offlineMinutes: 2 });
    s.history.insert.mockImplementation(async (p: HistoryPoint[]) => {
      if (p.some((x) => x.hostId === "evil")) throw new Error("invalid byte sequence");
      s.rows.push(...p);
    });
    for (let i = 0; i < 5; i++) await s.run().catch((e: Error) => expect(e.message).toBe("history of evil: invalid byte sequence"));
    expect(open(s, "offline").map((a) => a.hostId)).toEqual(["nas"]);
    expect(s.rows.some((r) => r.hostId === "local")).toBe(true);
    expect(s.rows.some((r) => r.hostId === "evil")).toBe(false);
  });

  it("opens disk alert after two high samples, holds in hysteresis band, and resolves at clear threshold", async () => {
    const s = setup({});
    s.localDisk.value = 95;
    await s.run(1);
    expect(open(s)).toEqual([]);
    await s.run(1);
    expect(open(s)).toEqual([expect.objectContaining({ hostId: "local", type: "disk", message: "Disk usage above 90% (95.0%)" })]);
    s.localDisk.value = 88;
    await s.run(1);
    expect(open(s)).toHaveLength(1);
    s.localDisk.value = 85;
    await s.run(1);
    expect(open(s)).toEqual([]);
  });

  it("temperature alert opens for the hot host only (named by host), updates, resolves", async () => {
    const s = setup({ good: "good" });
    await s.run(1);
    s.agentTemp.good = 75;
    await s.run(1);
    expect(open(s)).toEqual([]); // one hot sample is not enough (PD-19)
    await s.run(1);
    expect(open(s)).toEqual([expect.objectContaining({ hostId: "good", type: "temperature", severity: "warning", message: "Temperature above 70 °C (75.0 °C)" })]);
    s.agentTemp.good = 78;
    await s.run(1);
    expect(open(s)[0].message).toBe("Temperature above 70 °C (78.0 °C)");
    s.agentTemp.good = 60;
    await s.run(1);
    expect(open(s)).toEqual([]);
    expect(s.store.rows[0].resolvedAt).not.toBeNull();
  });

  it("pushes the open-alert state with host labels once per tick, only while holding the lock (Kuma, 3.2)", async () => {
    const pushes: Array<{ open: Alert[]; label: string }> = [];
    const pushAlertState = vi.fn(async (openAlerts: Alert[], labelOf: (id: string) => string) => {
      pushes.push({ open: openAlerts, label: labelOf("good") });
    });
    const s = setup({ good: "good" }, { pushAlertState });
    await s.run(1);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toEqual({ open: [], label: "GOOD" });
    s.agentTemp.good = 75;
    await s.run(2);
    expect(pushes).toHaveLength(3);
    expect(pushes[2].open).toEqual([expect.objectContaining({ hostId: "good", type: "temperature" })]);
    s.lock.held = false; // another hub instance holds the lock: it pushes, this one doesn't
    await s.run(1);
    expect(pushes).toHaveLength(3);
    s.lock.held = true;
    pushAlertState.mockRejectedValueOnce(new Error("kuma down"));
    await s.run(1); // a failing push never fails the tick
    await new Promise((r) => setTimeout(r, 0));
    expect(s.logger.warn).toHaveBeenCalledWith(expect.stringContaining("Kuma state push failed: kuma down"));
  });

  it("temperature hysteresis: a host hovering around 70 °C does not flap (PD-19)", async () => {
    const s = setup({ good: "good" });
    s.agentTemp.good = 71;
    await s.run(2);
    expect(open(s)).toHaveLength(1);
    for (const t of [69, 70, 71, 68.5, 70]) { // dips that stay above 67 °C keep it open
      s.agentTemp.good = t;
      await s.run(1);
      expect(open(s), `${t} °C`).toHaveLength(1);
    }
    s.agentTemp.good = 67;
    await s.run(1);
    expect(open(s)).toEqual([]);
    for (const t of [71, 69, 71]) { // hot samples not in a row don't reopen it
      s.agentTemp.good = t;
      await s.run(1);
      expect(open(s), `${t} °C`).toEqual([]);
    }
    expect(s.store.rows).toHaveLength(1);
  });

  it("offline alert after N minutes of continuous failure, since the last seen time; resolves when back", async () => {
    const fleet: Fleet = { flaky: "good" };
    const s = setup(fleet, { offlineMinutes: 5 });
    await s.run(2); // seen at T0+1min
    const lastSeen = s.hostHub.lastSeenAt("flaky")!;
    fleet.flaky = "down";
    await s.run(5); // failing 0..4 minutes
    expect(open(s, "offline")).toEqual([]);
    await s.run(1); // 5 minutes of failures
    expect(open(s, "offline")).toEqual([expect.objectContaining({ hostId: "flaky", severity: "critical", startedAt: new Date(lastSeen) })]);
    await s.run(3);
    expect(s.store.rows.filter((a) => a.type === "offline")).toHaveLength(1); // no duplicates
    fleet.flaky = "good";
    await s.run(1);
    expect(open(s, "offline")).toEqual([]);
  });

  it("offline fires on the tick N minutes after the first failure even when the timer runs a little early", async () => {
    const s = setup({ gone: "down" }, { offlineMinutes: 1 });
    await s.tick(); // first failed poll
    s.advance(MIN - 40); // setInterval drift
    await s.tick();
    expect(open(s, "offline")).toEqual([expect.objectContaining({ hostId: "gone" })]);
  });

  it("after a hub restart: no offline alert for a host it hasn't polled for N minutes yet", async () => {
    const s = setup({ gone: "down" }, { offlineMinutes: 5 });
    await s.run(4);
    expect(open(s)).toEqual([]);
  });

  it("after a hub restart: an open alert from before is loaded, kept while still offline, resolved when back", async () => {
    const fleet: Fleet = { gone: "down" };
    const before: Alert = {
      id: 7, hostId: "gone", type: "offline", severity: "critical", message: "Not answering since …",
      startedAt: new Date(T0 - 60 * MIN), resolvedAt: null,
    };
    const store = memoryAlertStore([before]);
    const s = setup(fleet, { store, latest: new Map([["gone", { hostId: "gone", timestamp: new Date(T0 - 61 * MIN).toISOString() } as HistoryPoint]]) });
    await s.run(2);
    expect(s.alerts.openAlerts("gone")).toEqual([expect.objectContaining({ id: 7 })]); // survived the restart
    expect(store.rows).toHaveLength(1);
    expect(s.hostHub.lastSeenAt("gone")).toBe(T0 - 61 * MIN); // seeded from history
    fleet.gone = "good";
    await s.run(1);
    expect(open(s)).toEqual([]);
  });

  it("resolves the open alerts of a host that is no longer configured (and leaves the others)", async () => {
    const mk = (id: number, hostId: string, type: Alert["type"]): Alert => ({
      id, hostId, type, severity: "critical", message: "Not answering since …", startedAt: new Date(T0 - 60 * MIN), resolvedAt: null,
    });
    const store = memoryAlertStore([mk(1, "retired", "offline"), mk(2, "retired", "service:nginx"), mk(3, "kept", "offline"), mk(4, "local", "temperature")]);
    const s = setup({ kept: "down" }, { store });
    s.agentTemp.local = 80; // still hot: the local alert must stay open
    await s.run(1);
    expect(open(s).map((a) => a.id).sort()).toEqual([3, 4]);
    expect(store.rows.filter((a) => a.hostId === "retired").every((a) => a.resolvedAt !== null)).toBe(true);
    expect(s.alerts.openAlerts("retired")).toEqual([]);
    expect(s.logger.info).toHaveBeenCalledWith(expect.stringContaining('host "retired": no longer configured'));
    await s.run(1); // only once: nothing left to resolve, nothing logged again
    expect(s.logger.info.mock.calls.filter((c) => String(c[0]).includes("no longer configured"))).toHaveLength(2);
  });

  it("a workstation (PIDECK_WORKSTATIONS) that is off opens no offline alert, others still do; the clock keeps its last-seen time", async () => {
    const fleet: Fleet = { desk: "good", vps: "good" };
    const s = setup(fleet, { workstations: ["desk"] });
    await s.run(2);
    const lastUp = s.clock() - MIN;
    fleet.desk = "down";
    fleet.vps = "down";
    await s.run(30);
    expect(open(s).map((a) => [a.hostId, a.type])).toEqual([["vps", "offline"]]);
    expect(s.hostHub.lastSeenAt("desk")).toBe(lastUp);
    expect(s.hostHub.snapshot().find((h) => h.id === "desk")).toMatchObject({ status: "offline", workstation: true });
    expect(s.hostHub.snapshot().find((h) => h.id === "vps")).not.toHaveProperty("workstation");
    fleet.desk = "good";
    await s.run(2);
    expect(s.hostHub.snapshot().find((h) => h.id === "desk")).toMatchObject({ status: "online", workstation: true });
  });

  it("a workstation that does not answer in time is not logged as skipped every minute", async () => {
    const s = setup({ desk: "slow" }, { workstations: ["desk"], agentTimeoutMs: 1000 });
    await s.run(2);
    expect(s.logger.warn).not.toHaveBeenCalled();
    expect(open(s)).toEqual([]);
  });

  it("an offline alert from before the host was listed as a workstation resolves", async () => {
    const store = memoryAlertStore();
    const before = setup({ desk: "down" }, { store });
    await before.run(7);
    expect(open(before, "offline")).toHaveLength(1);
    const after = setup({ desk: "down" }, { store, workstations: ["desk"] });
    await after.run(2);
    expect(open(after)).toEqual([]);
  });

  it("after a hub restart: last seen comes from the rollups only when the raw history has nothing", async () => {
    const hour = new Date(T0 - 72 * 3_600_000);
    const row = { hostId: "nas", timestamp: new Date(T0 - 10 * MIN).toISOString() } as HistoryPoint;
    const s = setup({ desk: "down", nas: "down", never: "down" }, { latest: new Map([["nas", row]]), latestHours: new Map([["desk", hour], ["nas", hour]]) });
    await s.run(1);
    expect(s.hostHub.lastSeenAt("desk")).toBe(hour.getTime() + 3_600_000);
    expect(s.hostHub.lastSeenAt("nas")).toBe(T0 - 10 * MIN);
    expect(s.hostHub.lastSeenAt("never")).toBeNull();
  });

  it("local host: temperature only (never 'offline')", async () => {
    const s = setup({});
    s.agentTemp.local = 72;
    await s.run(2);
    expect(open(s)).toEqual([expect.objectContaining({ hostId: "local", type: "temperature" })]);
  });
});

describe("alert manager", () => {
  it("open → update → resolve; unknown changes nothing; state survives a new manager (restart)", async () => {
    const store = memoryAlertStore();
    let t = T0;
    const m1 = createAlertManager({ store, now: () => new Date(t) });
    await m1.load();
    expect(await m1.evaluate("p2", "temperature", true, { severity: "warning", message: "a" })).toBe("opened");
    expect(await m1.evaluate("p2", "temperature", true, { severity: "warning", message: "a" })).toBe("none");
    expect(await m1.evaluate("p2", "temperature", true, { severity: "warning", message: "b" })).toBe("updated");
    expect(await m1.evaluate("p2", "temperature", null, { severity: "warning", message: "c" })).toBe("none");
    const m2 = createAlertManager({ store, now: () => new Date(t) }); // the hub restarted
    await m2.load();
    expect(m2.openAlerts()).toEqual([expect.objectContaining({ hostId: "p2", message: "b" })]);
    t += MIN;
    expect(await m2.evaluate("p2", "temperature", false, { severity: "warning", message: "" })).toBe("resolved");
    expect(store.rows[0].resolvedAt).toEqual(new Date(T0 + MIN));
    await m2.pruneResolved(new Date(T0 + 2 * MIN));
    expect(store.rows).toEqual([]);
  });
});

const svc = (unit: string, health: CompactService["health"], over: Partial<CompactService> = {}): CompactService => ({
  unit, user: false, health, listed: true, state: health === "ok" ? "active" : health === "fail" ? "failed" : "inactive", since: null, ...over,
});

describe("hub sampler: service alerts (2.8)", () => {
  it("caps the service alerts one agent can open (LOGIC-006)", async () => {
    const s = setup({ evil: "good" });
    s.agentServices.evil = Array.from({ length: 400 }, (_, i) => ({ unit: `u${i}.service`, user: false, health: "fail" as const, listed: true, state: "failed", since: null }));
    await s.run(6);
    expect(open(s)).toHaveLength(100);
  });

  it("a listed unit down for PIDECK_SERVICE_ALERT_MINUTES opens one alert (since the unit's state change), resolves when active", async () => {
    const s = setup({ p4: "good" });
    const since = new Date(T0 - 10 * 60 * MIN).toISOString(); // down for 10 h already
    s.agentServices.p4 = [svc("nginx", "ok"), svc("edge-mail-listener", "warn", { user: true, since })];
    await s.run(3); // 0, 1, 2 minutes of "inactive" samples
    expect(open(s, "service:user:edge-mail-listener")).toEqual([]);
    await s.run(1); // 3 minutes
    expect(open(s)).toEqual([expect.objectContaining({
      hostId: "p4", type: "service:user:edge-mail-listener", severity: "warning", message: "edge-mail-listener (user) is inactive", startedAt: new Date(since),
    })]);
    await s.run(2);
    expect(s.store.rows).toHaveLength(1); // no duplicates
    s.agentServices.p4 = [svc("nginx", "ok"), svc("edge-mail-listener", "ok", { user: true })];
    await s.run(1);
    expect(open(s)).toEqual([]);
  });
  it("failed / not found are critical; the local host alerts too", async () => {
    const s = setup({});
    s.agentServices.local = [svc("typo", "fail", { state: "not-found" }), svc("nginx", "fail")];
    await s.run(4);
    expect(open(s).map((a) => [a.type, a.severity, a.message])).toEqual([
      ["service:typo", "critical", "typo is not found"], ["service:nginx", "critical", "nginx is failed"],
    ]);
  });
  it("unlisted failed units show (overview) but never alert", async () => {
    const s = setup({ nas: "good" });
    s.agentServices.nas = [svc("nginx", "ok"), svc("pkgctl-HyperBackup-ED.service", "fail", { listed: false })];
    await s.run(10);
    expect(open(s)).toEqual([]);
    expect(s.lastServices.get("nas")).toHaveLength(2);
  });
  it("an offline host: no service alerts (offline covers it); the streak doesn't grow while unknown", async () => {
    const fleet: Fleet = { p3: "good" };
    const s = setup(fleet, { offlineMinutes: 60 });
    s.agentServices.p3 = [svc("vnstat", "warn")];
    await s.run(1);
    fleet.p3 = "down";
    await s.run(10);
    expect(open(s).filter((a) => a.type.startsWith("service:"))).toEqual([]);
  });
  it("an agent without services in its sample (< 2.8, no systemd): no service alerts, no overview data", async () => {
    const s = setup({ old: "good" });
    await s.run(5);
    expect(open(s)).toEqual([]);
    expect(s.lastServices.has("old")).toBe(false);
  });
  it("unknown (user manager unreachable) changes nothing; a unit taken off the list resolves its alert", async () => {
    const s = setup({ p2: "good" });
    s.agentServices.p2 = [svc("syncthing", "fail", { user: true })];
    await s.run(4);
    expect(open(s)).toHaveLength(1);
    s.agentServices.p2 = [svc("syncthing", "unknown", { user: true })];
    await s.run(2);
    expect(open(s)).toHaveLength(1); // still open, not resolved by "unknown"
    s.agentServices.p2 = [];
    await s.run(1);
    expect(open(s)).toEqual([]);
  });
});
