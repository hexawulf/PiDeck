import { describe, expect, it, vi } from "vitest";
import { hostTokenKey, parseHosts } from "../../server/config";
import { createHostHub } from "../../server/hosts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const host = { id: "pi-media", label: "pi-media", url: "http://192.0.2.20:5016", token: TOKEN };

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

function hub(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, opts: Partial<Parameters<typeof createHostHub>[0]> = {}) {
  const f = vi.fn(fetchImpl);
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const h = createHostHub({
    hosts: [host], fetchImpl: f as unknown as typeof fetch, now: clock.now, hubVersion: "2.4.0", localLabel: "hub",
    infoTimeoutMs: 50, proxyTimeoutMs: 50, ...opts,
  });
  return { h, f, clock };
}

describe("parseHosts", () => {
  const warn = vi.fn();
  it("reads ids, URLs, tokens and labels", () => {
    const hosts = parseHosts({
      PIDECK_HOSTS: "pi-media=http://192.0.2.20:5016, vps-edge=https://10.8.0.3:5016/",
      PIDECK_HOST_TOKEN_PI_MEDIA: TOKEN,
      PIDECK_HOST_TOKEN_VPS_EDGE: TOKEN,
      PIDECK_HOST_LABELS: "pi-media=pi-media (LAN)",
    }, warn);
    expect(hosts).toEqual([
      { id: "pi-media", label: "pi-media (LAN)", url: "http://192.0.2.20:5016", token: TOKEN },
      { id: "vps-edge", label: "vps-edge", url: "https://10.8.0.3:5016", token: TOKEN },
    ]);
  });
  it("token variable name: upper-case, - → _", () => {
    expect(hostTokenKey("vps-edge")).toBe("PIDECK_HOST_TOKEN_VPS_EDGE");
  });
  it.each([
    ["bad id", "Node2=http://h:1"],
    ["reserved id", "local=http://h:1"],
    ["id too long", `${"a".repeat(33)}=http://h:1`],
    ["no =", "pi-media"],
    ["not a URL", "pi-media=nope"],
    ["file URL", "pi-media=file:///etc/passwd"],
    ["credentials", "pi-media=http://u:p@h:1"],
    ["path", "pi-media=http://h:1/api"],
    ["query", "pi-media=http://h:1?x=1"],
    ["fragment", "pi-media=http://h:1#x"],
  ])("skips %s with a warning", (_name, value) => {
    const w = vi.fn();
    expect(parseHosts({ PIDECK_HOSTS: value, PIDECK_HOST_TOKEN_PI_MEDIA: TOKEN, PIDECK_HOST_TOKEN_LOCAL: TOKEN }, w)).toEqual([]);
    expect(w).toHaveBeenCalled();
  });
  it("skips a host without a usable token, without printing any token", () => {
    const w = vi.fn();
    expect(parseHosts({ PIDECK_HOSTS: "pi-media=http://h:1", PIDECK_HOST_TOKEN_PI_MEDIA: "short" }, w)).toEqual([]);
    expect(w.mock.calls.join(" ")).toContain("PIDECK_HOST_TOKEN_PI_MEDIA");
    expect(w.mock.calls.join(" ")).not.toContain("short");
  });
  it("skips duplicates and warns about labels for unknown hosts", () => {
    const w = vi.fn();
    const hosts = parseHosts({
      PIDECK_HOSTS: "a=http://h:1,a=http://h:2", PIDECK_HOST_TOKEN_A: TOKEN, PIDECK_HOST_LABELS: "b=B",
    }, w);
    expect(hosts.map((h) => h.url)).toEqual(["http://h:1"]);
    expect(w).toHaveBeenCalledTimes(2);
  });
  it("no PIDECK_HOSTS = no hosts, no warnings", () => {
    const w = vi.fn();
    expect(parseHosts({}, w)).toEqual([]);
    expect(w).not.toHaveBeenCalled();
  });
});

describe("PIDECK_WORKSTATIONS", () => {
  it("marks the listed hosts only; an unknown id is a warning", () => {
    const w = vi.fn();
    const hosts = parseHosts({
      PIDECK_HOSTS: "desk=http://h:1,nas=http://h:2", PIDECK_HOST_TOKEN_DESK: TOKEN, PIDECK_HOST_TOKEN_NAS: TOKEN,
      PIDECK_WORKSTATIONS: " desk, ,gone",
    }, w);
    expect(hosts.map((h) => [h.id, h.workstation])).toEqual([["desk", true], ["nas", undefined]]);
    expect(w.mock.calls).toEqual([['[config] PIDECK_WORKSTATIONS: no host "gone"']]);
  });
});

describe("GET /api/hosts (list)", () => {
  it("lists the hub as local first, then each agent's status", async () => {
    const { h } = hub(async () => json({ version: "2.4.1", hostname: "pi-media" }));
    const [local, remote] = await h.list();
    expect(local).toMatchObject({ id: "local", label: "hub", local: true, status: "online", version: "2.4.0" });
    expect(remote).toMatchObject({ id: "pi-media", local: false, status: "online", version: "2.4.1" });
    expect(remote.lastSeen).toBe(new Date(1_000_000).toISOString());
  });
  it("keeps a live 2.x agent online when the hub runs 3.x", async () => {
    const { h } = hub(async () => json({ version: "2.14.1", capabilities: { sample: true, logs: true, services: true, paths: ["/api/agent/sample"] } }), { hubVersion: "3.0.0" });
    const remote = (await h.list())[1];
    expect(remote.status).toBe("online");
    expect(remote).toMatchObject({ protocolVersion: null, capabilities: { sample: true, logs: true, services: true, paths: true } });
  });
  it("reports the advertised wire protocol and missing optional capabilities", async () => {
    const { h } = hub(async () => json({ version: "3.0.0", protocolVersion: 1, capabilities: { sample: true, logs: false, services: true, paths: [] } }));
    expect((await h.list())[1]).toMatchObject({ status: "online", protocolVersion: 1, capabilities: { sample: true, logs: false, services: true, paths: false } });
  });
  it("auth-error on 401, offline on refusal or timeout", async () => {
    expect((await hub(async () => new Response("", { status: 401 })).h.list())[1].status).toBe("auth-error");
    expect((await hub(async () => { throw new TypeError("fetch failed"); }).h.list())[1].status).toBe("offline");
    const hanging = (_u: string, init: RequestInit) =>
      new Promise<Response>((_r, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    const started = Date.now();
    expect((await hub(hanging).h.list())[1].status).toBe("offline");
    expect(Date.now() - started).toBeLessThan(1000); // one short timeout, not the default
  });
  it("caches each host's status for cacheMs and shares an in-flight check", async () => {
    const { h, f, clock } = hub(async () => json({ version: "2.4.0" }));
    await Promise.all([h.list(), h.list()]);
    await h.list();
    expect(f).toHaveBeenCalledTimes(1);
    clock.advance(15_001);
    await h.list();
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe("GET /api/hosts/:id/* (proxy)", () => {
  it("strips control characters from the strings an agent reports (API-003)", async () => {
    const { h } = hub(async () => json({ version: "4.0\u0000\n[audit] forged", platform: { os: "Linux\u001b[2J" } }));
    const remote = (await h.list())[1];
    expect(remote.version).toBe("4.0  [audit] forged");
    expect(remote.platform!.os).toBe("Linux");
  });
  it("forwards an allowlisted GET with only the bearer token", async () => {
    const { h, f } = hub(async () => json({ total: 1 }));
    expect(await h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram")).toEqual({ status: 200, body: { total: 1 } });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("http://192.0.2.20:5016/api/metrics/ram");
    expect(init).toMatchObject({ method: "GET", redirect: "error" });
    expect(init.headers).toEqual({ authorization: `Bearer ${TOKEN}`, accept: "application/json" });
  });
  it("404 for an unknown host, 400 for a path off the allowlist — without calling out", async () => {
    const { h, f } = hub(async () => json({}));
    expect((await h.proxy("nope", "/api/hosts/nope/metrics/ram")).status).toBe(404);
    for (const u of ["/api/hosts/pi-media/metrics/%2e%2e/auth/me", "/api/hosts/pi-media/system/history", "/api/hosts/pi-media/metrics/ram?x=1"]) {
      expect((await h.proxy("pi-media", u)).status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
  });
  it("maps refusal to 502 {offline} with the last-seen time", async () => {
    let up = true;
    const { h, clock } = hub(async () => { if (!up) throw new TypeError("ECONNREFUSED"); return json({ ok: 1 }); });
    await h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram");
    clock.advance(60_000);
    up = false;
    const r = await h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram");
    expect(r).toEqual({ status: 502, body: { offline: true, host: "pi-media", lastSeen: new Date(1_000_000).toISOString() } });
    expect((await h.list())[1].status).toBe("offline");
  });
  it("maps a timeout (headers or body) to 504 {timeout} and leaves the host online (PD-20)", async () => {
    const slowBody = () => new Response(new ReadableStream({ start() { /* never sends */ } }), { headers: { "content-type": "application/json" } });
    const hanging = (init: RequestInit) =>
      new Promise<Response>((_r, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    for (const slow of [async () => slowBody(), hanging]) {
      const { h } = hub(async (url, init) => (url.endsWith("/api/agent/info") ? json({ version: "2.4.0" }) : slow(init)));
      expect((await h.list())[1].status).toBe("online");
      expect(await h.proxy("pi-media", "/api/hosts/pi-media/metrics/firewall-status")).toEqual({ status: 504, body: { timeout: true, host: "pi-media" } });
      expect((await h.list())[1].status).toBe("online");
    }
  });
  it("the status check still calls a host that doesn't answer in time offline", async () => {
    const { h } = hub(async () => new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    expect((await h.list())[1].status).toBe("offline");
  });
  it("maps 401/403/429 to 502 {auth}", async () => {
    for (const status of [401, 403, 429]) {
      const { h } = hub(async () => new Response('{"message":"Unauthorized"}', { status }));
      expect(await h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram")).toEqual({ status: 502, body: { auth: true, host: "pi-media" } });
    }
  });
  it("never passes the agent's error text through", async () => {
    const { h } = hub(async () => json({ message: "secret internals" }, { status: 500 }));
    const r = await h.proxy("pi-media", "/api/hosts/pi-media/system/info");
    expect(r).toEqual({ status: 502, body: { badResponse: true, host: "pi-media" } });
  });
  it("rejects non-JSON and oversized responses", async () => {
    const html = hub(async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
    expect((await html.h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram")).body).toMatchObject({ badResponse: true });
    const garbage = hub(async () => new Response("{nope", { headers: { "content-type": "application/json" } }));
    expect((await garbage.h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram")).body).toMatchObject({ badResponse: true });
    const big = "x".repeat(2000);
    const streamed = hub(async () => new Response(JSON.stringify(big), { headers: { "content-type": "application/json" } }), { maxBytes: 1000 });
    expect((await streamed.h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram")).body).toMatchObject({ badResponse: true });
    const declared = hub(async () => new Response("{}", { headers: { "content-type": "application/json", "content-length": String(2 * 1024 * 1024) } }));
    expect((await declared.h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram")).body).toMatchObject({ badResponse: true });
  });
  it("rejects JSON nested so deeply that encoding it again could overflow the stack (API-002)", async () => {
    const nested = (n: number) => '{"a":'.repeat(n) + "1" + "}".repeat(n);
    const answer = (n: number) => hub(async () => new Response(nested(n), { headers: { "content-type": "application/json" } })).h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram");
    expect((await answer(5000)).body).toMatchObject({ badResponse: true });
    expect((await answer(20)).status).toBe(200);
  });
  it("a good answer brings an offline host back online", async () => {
    let up = false;
    const { h } = hub(async () => { if (!up) throw new TypeError("down"); return json({ version: "2.4.0" }); });
    expect((await h.list())[1].status).toBe("offline");
    up = true;
    await h.proxy("pi-media", "/api/hosts/pi-media/metrics/ram");
    expect((await h.list())[1].status).toBe("online");
  });
});
