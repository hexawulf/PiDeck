import crypto from "crypto";
import http from "http";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAlertManager, memoryAlertStore } from "../../server/services/alerts";
import {
  classifyIp,
  createNotificationDispatcher,
  getNotificationAdapter,
  isIpAllowed,
  memoryNotificationStore,
  resolveAndValidateEgress,
  scrubNotificationError,
  sendPinnedNotificationRequest,
  toChannelView,
  validateNotificationUrlSyntax,
} from "../../server/services/notifications";
import { registerNotificationRoutes } from "../../server/routes/notifications";

const PRIV_192 = ["192", "168", "1", "10"].join(".");
const LOOP_V4 = ["127", "0", "0", "1"].join(".");
const META_V4 = ["169", "254", "169", "254"].join(".");

const servers: http.Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
});

async function startServer(handler: http.RequestListener): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, LOOP_V4, () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("expected tcp address");
  return { server, port: addr.port };
}

describe("notifications SSRF egress guard", () => {
  it("classifies loopback, link-local/metadata, private, ULA, and IPv6-embedded IPv4 ranges", () => {
    expect(classifyIp(LOOP_V4)).toBe("loopback");
    expect(classifyIp("::1")).toBe("loopback");
    expect(classifyIp(`::ffff:${LOOP_V4}`)).toBe("loopback");
    expect(classifyIp("::ffff:7f00:1")).toBe("loopback");
    expect(classifyIp(META_V4)).toBe("link_local");
    expect(classifyIp(`::ffff:${META_V4}`)).toBe("link_local");
    expect(classifyIp(`64:ff9b::${META_V4}`)).toBe("link_local");
    expect(classifyIp("fe80::1")).toBe("link_local");
    expect(classifyIp("10.0.0.5")).toBe("private");
    expect(classifyIp("172.16.4.2")).toBe("private");
    expect(classifyIp(PRIV_192)).toBe("private");
    expect(classifyIp("fd12:3456:789a::1")).toBe("private");
    expect(classifyIp("1.1.1.1")).toBe("public");
    expect(classifyIp("2606:4700:4700::1111")).toBe("public");
  });

  it("blocks private by default, permits private with allowPrivate, and always blocks metadata/loopback unless explicitly opted in", () => {
    expect(isIpAllowed(META_V4, { allowPrivate: true, allowLoopback: true }).allowed).toBe(false);
    expect(isIpAllowed("fe80::1", { allowPrivate: true, allowLoopback: true }).allowed).toBe(false);
    expect(isIpAllowed(LOOP_V4, { allowPrivate: true, allowLoopback: false }).allowed).toBe(false);
    expect(isIpAllowed(LOOP_V4, { allowPrivate: false, allowLoopback: true }).allowed).toBe(false);
    expect(isIpAllowed(LOOP_V4, { allowPrivate: true, allowLoopback: true }).allowed).toBe(true);
    expect(isIpAllowed(PRIV_192, { allowPrivate: false }).allowed).toBe(false);
    expect(isIpAllowed(PRIV_192, { allowPrivate: true }).allowed).toBe(true);
    expect(isIpAllowed("fd00::1", { allowPrivate: false }).allowed).toBe(false);
    expect(isIpAllowed("fd00::1", { allowPrivate: true }).allowed).toBe(true);
  });

  it("rejects non-http(s), credentials in URL, plain HTTP on public targets, and mixed DNS responses", async () => {
    expect(validateNotificationUrlSyntax("file:///etc/passwd").ok).toBe(false);
    expect(validateNotificationUrlSyntax("https://user:pass@example.com/pideck").ok).toBe(false);
    expect(validateNotificationUrlSyntax("http://hooks.example.org/pideck").ok).toBe(false);
    expect(validateNotificationUrlSyntax("http://1.1.1.1/hook", { allowPrivate: true }).ok).toBe(false);

    // DNS returns one public IP and one metadata IP -> must reject entire request.
    const lookupAll = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 as const },
      { address: META_V4, family: 4 as const },
    ]);
    const mixed = await resolveAndValidateEgress("https://rebind.example.org/hook", { lookupAll });
    expect(mixed.ok).toBe(false);
    expect(lookupAll).toHaveBeenCalledTimes(1);
  });

  it("pins DNS once, refuses 3xx redirects without following, and caps response body", async () => {
    let redirectFollowed = false;
    const { port } = await startServer((req, res) => {
      if (req.url === "/redirect") {
        res.statusCode = 302;
        res.setHeader("Location", "/secret");
        res.end();
        return;
      }
      if (req.url === "/secret") {
        redirectFollowed = true;
        res.statusCode = 200;
        res.end("leaked");
        return;
      }
      if (req.url === "/huge") {
        res.statusCode = 200;
        res.end("A".repeat(32_000));
        return;
      }
      res.statusCode = 200;
      res.end("ok");
    });

    const lookupAll = vi.fn(async () => [{ address: LOOP_V4, family: 4 as const }]);
    const redir = await sendPinnedNotificationRequest(
      `http://receiver.local:${port}/redirect`,
      { headers: { "Content-Type": "application/json" }, body: "{}" },
      { allowPrivate: true, allowLoopback: true, lookupAll },
    );
    expect(redir.ok).toBe(false);
    expect(redir.status).toBe(302);
    expect(redirectFollowed).toBe(false);
    expect(lookupAll).toHaveBeenCalledTimes(1);

    const huge = await sendPinnedNotificationRequest(
      `http://receiver.local:${port}/huge`,
      { headers: { "Content-Type": "application/json" }, body: "{}" },
      { allowPrivate: true, allowLoopback: true, lookupAll, maxResponseBytes: 512 },
    );
    expect(huge.ok).toBe(true);
    if (huge.ok) expect(huge.bodyPreview.length).toBeLessThanOrEqual(256);
  });

  it("enforces one total deadline across DNS and a continuously trickling response", async () => {
    let requests = 0;
    const { port } = await startServer((_req, res) => {
      requests += 1;
      res.writeHead(200, { "Content-Type": "text/plain" });
      let chunks = 0;
      const timer = setInterval(() => {
        chunks += 1;
        res.write(".");
        if (chunks === 10) {
          clearInterval(timer);
          res.end();
        }
      }, 20);
      res.on("close", () => clearInterval(timer));
    });

    const dnsResult = await sendPinnedNotificationRequest(
      `http://receiver.local:${port}/dns`,
      { headers: { "Content-Type": "application/json" }, body: "{}" },
      {
        allowPrivate: true,
        allowLoopback: true,
        timeoutMs: 40,
        lookupAll: () => new Promise((resolve) => setTimeout(() => resolve([{ address: LOOP_V4, family: 4 }]), 120)),
      },
    );
    expect(dnsResult.ok).toBe(false);
    if (!dnsResult.ok) expect(dnsResult.error).toMatch(/total deadline/i);
    await new Promise((resolve) => setTimeout(resolve, 140));
    expect(requests).toBe(0);

    const trickleResult = await sendPinnedNotificationRequest(
      `http://${LOOP_V4}:${port}/trickle`,
      { headers: { "Content-Type": "application/json" }, body: "{}" },
      { allowPrivate: true, allowLoopback: true, timeoutMs: 60, maxResponseBytes: 1024 },
    );
    expect(trickleResult.ok).toBe(false);
    if (!trickleResult.ok) expect(trickleResult.error).toMatch(/total deadline/i);
  });
});

describe("notifications adapters, dispatcher, dedupe, quiet windows, and secret masking", () => {
  it("builds valid HMAC-signed webhook requests and Bearer-authed ntfy requests", () => {
    const payload = {
      event: "opened" as const,
      alertId: 7,
      hostId: "pi-media",
      hostLabel: "pi-media (Pi 5)",
      alertType: "temperature",
      severity: "warning" as const,
      message: "Temperature above 70 °C (74.2 °C)",
      timestamp: "2026-12-05T16:00:00.000Z",
    };

    const wh = getNotificationAdapter("webhook").buildRequest(
      { id: 1, name: "Ops", type: "webhook", url: "https://hooks.example.org/pideck", secret: "wh-canary-999", enabled: true },
      payload,
    );
    const expectedSig = crypto.createHmac("sha256", "wh-canary-999").update(wh.body).digest("hex");
    expect(wh.headers["X-PiDeck-Signature-256"]).toBe(`sha256=${expectedSig}`);
    expect(wh.body).not.toContain("wh-canary-999");

    const ntfy = getNotificationAdapter("ntfy").buildRequest(
      { id: 2, name: "Ntfy", type: "ntfy", url: "https://ntfy.example.org/ops", secret: "ntfy-canary-888", enabled: true },
      payload,
    );
    expect(ntfy.headers.Authorization).toBe("Bearer ntfy-canary-888");
    expect(ntfy.headers.Title).toContain("pi-media (Pi 5)");
    expect(ntfy.body).not.toContain("ntfy-canary-888");
  });

  it("delivers open and resolve events end-to-end to a local receiver, enforces quiet windows, dedupe, retries, rate limits, and 50-row cap", async () => {
    const received: Array<{ event: string; sig?: string; rawBody: string }> = [];
    const { port } = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const parsed = JSON.parse(rawBody) as { event: string };
        received.push({ event: parsed.event, sig: req.headers["x-pideck-signature-256"] as string | undefined, rawBody });
        res.statusCode = 200;
        res.end("accepted");
      });
    });

    const store = memoryNotificationStore();
    const secret = "super-secret-canary-42";
    const channel = await store.createChannel(
      { name: "Local Receiver", type: "webhook", url: `http://${LOOP_V4}:${port}/hook`, secret, enabled: true },
      new Date("2026-12-05T16:00:00Z"),
    );

    let quiet = false;
    const dispatcher = createNotificationDispatcher({
      store,
      now: () => new Date("2026-12-05T16:01:00Z"),
      egressOptions: () => ({ allowPrivate: true, allowLoopback: true }),
      loadQuietWindows: async () => (quiet ? [{ id: 1, hostId: "pi-media", startsAt: new Date("2026-12-05T15:00:00Z"), endsAt: new Date("2026-12-05T17:00:00Z") }] : []),
      retryDelaysMs: [0, 0],
      maxPerMinute: 100,
    });

    const alertManager = createAlertManager({
      store: memoryAlertStore(),
      now: () => new Date("2026-12-05T16:01:00Z"),
      onTransition: async (event, alert) => {
        await dispatcher.dispatchAlert(event, alert, "pi-media (Pi 5)");
      },
    });

    // Open -> delivered
    await alertManager.evaluate("pi-media", "temperature", true, { severity: "warning", message: "Temp 74 °C" });
    expect(received).toHaveLength(1);
    expect(received[0].event).toBe("opened");
    const expectedSig = `sha256=${crypto.createHmac("sha256", secret).update(received[0].rawBody).digest("hex")}`;
    expect(received[0].sig).toBe(expectedSig);

    // Duplicate dispatch for same (channel, alertId, event) -> deduped
    const openAlert = alertManager.openAlerts("pi-media")[0];
    const dupes = await dispatcher.dispatchAlert("opened", openAlert, "pi-media (Pi 5)");
    expect(dupes).toHaveLength(0);
    expect(received).toHaveLength(1);

    // Resolve -> delivered
    await alertManager.evaluate("pi-media", "temperature", false, { severity: "warning", message: "" });
    expect(received).toHaveLength(2);
    expect(received[1].event).toBe("resolved");

    // Quiet window active -> suppressed, no outbound HTTP call
    quiet = true;
    await alertManager.evaluate("pi-media", "disk", true, { severity: "warning", message: "Disk 95%" });
    expect(received).toHaveLength(2);
    const deliveries = await store.listDeliveries({ channelId: channel.id });
    expect(deliveries[0].status).toBe("suppressed");

    // Verify bounded retries (3 attempts on 503) & rate limit
    let failCount = 0;
    const flakyDispatcher = createNotificationDispatcher({
      store,
      now: () => new Date("2026-12-05T16:05:00Z"),
      loadQuietWindows: async () => [],
      retryDelaysMs: [0, 0],
      maxPerMinute: 2,
      send: async () => {
        failCount++;
        return { ok: false, status: 503, error: `Upstream failed with ${secret} Bearer tok123`, retryable: true };
      },
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });
    const d1 = await flakyDispatcher.sendTest(channel.id);
    expect(failCount).toBe(3);
    expect(d1?.status).toBe("failed");
    expect(d1?.attempts).toBe(3);
    expect(d1?.error).not.toContain(secret);
    expect(d1?.error).not.toContain("tok123");

    await flakyDispatcher.sendTest(channel.id); // 2nd in minute
    const d3 = await flakyDispatcher.sendTest(channel.id); // 3rd -> rate limited
    expect(d3?.status).toBe("rate_limited");

    // Verify 50-row cap per channel
    for (let i = 0; i < 60; i++) {
      await store.recordDelivery({
        channelId: channel.id,
        alertId: null,
        event: "test",
        hostId: "local",
        alertType: "test",
        status: "sent",
        httpStatus: 200,
        attempts: 1,
        error: null,
        createdAt: new Date(Date.parse("2026-12-05T17:00:00Z") + i * 1000),
      });
    }
    expect((await store.listDeliveries({ channelId: channel.id, limit: 200 })).length).toBe(50);
  });

  it("never exposes channel secrets via view helper, error scrubber, or HTTP API routes", async () => {
    const canary = "notify-route-secret-canary-xyz";
    const store = memoryNotificationStore();
    const dispatcher = createNotificationDispatcher({
      store,
      loadQuietWindows: async () => [],
      send: async () => ({ ok: false, status: 500, error: `bad secret=${canary}`, retryable: false }),
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    const app = express();
    app.use(express.json());
    registerNotificationRoutes(app, (_req, _res, next) => next(), { store, dispatcher });

    const { port } = await startServer(app);
    const base = `http://${LOOP_V4}:${port}`;

    const createRes = await fetch(`${base}/api/notifications/channels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Secret Hook", type: "webhook", url: "https://hooks.example.org/a", secret: canary }),
    });
    expect(createRes.status).toBe(201);
    const createText = await createRes.text();
    expect(createText).not.toContain(canary);
    const { channel } = JSON.parse(createText) as { channel: { id: number; hasSecret: boolean } };
    expect(channel.hasSecret).toBe(true);

    const listText = await (await fetch(`${base}/api/notifications/channels`)).text();
    expect(listText).not.toContain(canary);

    const testText = await (await fetch(`${base}/api/notifications/channels/${channel.id}/test`, { method: "POST" })).text();
    expect(testText).not.toContain(canary);

    const delivText = await (await fetch(`${base}/api/notifications/deliveries`)).text();
    expect(delivText).not.toContain(canary);

    // Direct helper checks
    const rawRow = await store.getChannel(channel.id);
    expect(JSON.stringify(toChannelView(rawRow!))).not.toContain(canary);
    expect(scrubNotificationError(`header Bearer ${canary}`, canary)).not.toContain(canary);
  });
});

describe("notification hardening (audit 2026-12-23)", () => {
  async function api() {
    const store = memoryNotificationStore();
    const dispatcher = createNotificationDispatcher({ store, loadQuietWindows: async () => [], send: async () => ({ ok: true, status: 200, error: null, retryable: false }) });
    const app = express();
    app.use(express.json());
    registerNotificationRoutes(app, (_req, _res, next) => next(), { store, dispatcher });
    const { port } = await startServer(app);
    const call = (method: string, path: string, body?: unknown) =>
      fetch(`http://${LOOP_V4}:${port}/api/notifications/channels${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
    return { store, call };
  }

  it("keeps a saved secret for its receiver only (AUTHZ-001)", async () => {
    const { store, call } = await api();
    const { id } = await store.createChannel({ name: "ntfy", type: "ntfy", url: "https://ntfy.example.org/alerts", secret: "tk_canary", enabled: true }, new Date());
    expect((await call("PUT", `/${id}`, { url: "https://evil.example.net/alerts" })).status).toBe(400);
    expect((await call("PUT", `/${id}`, { type: "webhook" })).status).toBe(400);
    expect(await store.getChannel(id)).toMatchObject({ url: "https://ntfy.example.org/alerts", type: "ntfy", secret: "tk_canary" });
    expect((await call("PUT", `/${id}`, { name: "renamed", type: "ntfy", url: "https://ntfy.example.org/other", enabled: false })).status).toBe(200);
    expect((await call("PUT", `/${id}`, { url: "https://new.example.net/alerts", secret: "tk_new" })).status).toBe(200);
    expect((await call("PUT", `/${id}`, { url: "https://third.example.net/alerts", secret: null })).status).toBe(200);
    const kuma = await store.createChannel({ name: "kuma", type: "kuma", url: "https://status.example.org/api/push/", secret: "push-canary", enabled: true }, new Date());
    expect((await call("PUT", `/${kuma.id}`, { url: "https://evil.example.net/api/push/" })).status).toBe(400);
  });

  it("leaves an audit line for every channel change, without URL or secret (LOGGING-001)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { call } = await api();
    const { channel } = (await (await call("POST", "", { name: "hook", type: "webhook", url: "https://hooks.example.org/T0KEN", secret: "canary" })).json()) as { channel: { id: number } };
    await call("PUT", `/${channel.id}`, { enabled: false });
    await call("POST", `/${channel.id}/test`);
    await call("DELETE", `/${channel.id}`);
    const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[audit]"));
    log.mockRestore();
    expect(lines.map((l) => /action=(\w+)/.exec(l)?.[1])).toEqual(["create", "update", "test", "delete"]);
    expect(lines[1]).toContain("fields=enabled");
    expect(lines.join("\n")).not.toMatch(/T0KEN|canary/);
  });

  const alertOf = (id: number, hostId: string, severity: "warning" | "critical" = "warning") =>
    ({ id, hostId, type: "service:x.service" as const, severity, message: "down", startedAt: new Date(), resolvedAt: null });

  it("a flooding host cannot use up another host's notifications; what waited is sent later (LOGIC-002)", async () => {
    let t = Date.parse("2026-12-23T10:00:00Z");
    const store = memoryNotificationStore();
    await store.createChannel({ name: "hook", type: "webhook", url: "https://hooks.example.org/a", secret: null, enabled: true }, new Date(t));
    const got: string[] = [];
    const d = createNotificationDispatcher({
      store, now: () => new Date(t), loadQuietWindows: async () => [],
      send: async (_u, i) => { got.push((JSON.parse(i.body) as { hostId: string }).hostId); return { ok: true, status: 200, error: null, retryable: false }; },
    });
    const flood = Array.from({ length: 60 }, (_, i) => alertOf(i + 1, "noisy"));
    for (const a of flood) await d.dispatchAlert("opened", a);
    await d.dispatchAlert("opened", alertOf(100, "nas", "critical"));
    expect(got.filter((h) => h === "noisy")).toHaveLength(10);
    expect(got).toContain("nas");
    t += 61_000;
    expect(await d.retryUndelivered(flood)).toBe(10); // its share for the next minute, no more
    expect(await d.retryUndelivered([])).toBe(0); // resolved meanwhile: not worth a message
    t += 61_000;
    expect(await d.retryUndelivered(flood)).toBe(0);
  });

  it("an alert that could not be delivered is sent when the receiver is back (LOGIC-003)", async () => {
    let up = false;
    let calls = 0;
    const store = memoryNotificationStore();
    await store.createChannel({ name: "hook", type: "webhook", url: "https://hooks.example.org/a", secret: null, enabled: true }, new Date());
    const d = createNotificationDispatcher({
      store, loadQuietWindows: async () => [], logger: { info: () => {}, warn: () => {}, error: () => {} },
      send: async () => { calls++; return { ok: up, status: up ? 200 : 400, error: up ? null : "down", retryable: false }; },
    });
    const open = [alertOf(1, "nas", "critical"), alertOf(2, "nas")];
    for (const a of open) await d.dispatchAlert("opened", a);
    calls = 0;
    expect(await d.retryUndelivered(open)).toBe(0);
    expect(calls).toBe(1); // a receiver that is down gets one attempt per round
    up = true;
    expect(await d.retryUndelivered(open)).toBe(2);
    expect(await d.retryUndelivered(open)).toBe(0);
    expect(store.deliveries.map((x) => x.status)).toEqual(["failed", "failed", "sent", "sent"]);
  });

  it("only global unicast IPv6 is public, and hidden IPv4 addresses are found (WEB-004)", () => {
    expect(classifyIp(`::ffff:0:${LOOP_V4}`)).toBe("loopback");
    for (const ip of ["64:ff9b:1::a00:1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1", "3fff::1", "100::1", "fec0::1", "4000::1", "5f00::1"]) {
      expect(isIpAllowed(ip, { allowPrivate: true, allowLoopback: true }).allowed, ip).toBe(false);
    }
    for (const ip of ["2001:4860:4860::8888", "2606:4700:4700::1111", "2a00:1450:4001::1"]) expect(isIpAllowed(ip).allowed, ip).toBe(true);
  });

  it("sends an ntfy title that HTTP headers can carry, whatever the host label (WEB-003)", () => {
    const channel = { id: 1, name: "n", type: "ntfy" as const, url: "https://ntfy.example.org/a", secret: null, enabled: true };
    const title = (hostLabel: string) => getNotificationAdapter("ntfy").buildRequest(channel, {
      event: "opened", alertId: 1, hostId: "nas", hostLabel, alertType: "disk", severity: "warning", message: "m", timestamp: "t" }).headers.Title;
    expect(title("nas")).toBe("[PiDeck] Alert: nas (disk)");
    const encoded = title("書斎 🖥".repeat(60));
    expect(() => new Headers({ Title: encoded })).not.toThrow();
    const text = Buffer.from(/^=\?UTF-8\?B\?(.+)\?=$/.exec(encoded)![1], "base64").toString("utf8");
    expect(text.startsWith("[PiDeck] Alert: 書斎 🖥")).toBe(true);
    expect(text).not.toContain("\ufffd");
  });
});
