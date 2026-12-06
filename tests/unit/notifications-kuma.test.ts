// Uptime Kuma push channels (3.2): URL handling, the adapter, state pushes and the routes.
import http from "http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import type { Alert } from "../../server/services/alerts";
import {
  createNotificationDispatcher,
  getNotificationAdapter,
  kumaPushUrl,
  kumaStateMessage,
  memoryNotificationStore,
  splitKumaPushUrl,
  toChannelView,
} from "../../server/services/notifications";
import { registerNotificationRoutes } from "../../server/routes/notifications";

const LOOP_V4 = ["127", "0", "0", "1"].join(".");
const TOKEN = "kumaPushCanary42";
const quietLogger = { info: () => {}, warn: () => {}, error: () => {} };

const servers: http.Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
});

async function startServer(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, LOOP_V4, () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("expected tcp address");
  return addr.port;
}

const alert = (id: number, hostId: string, message: string, severity: "warning" | "critical" = "warning"): Alert => ({
  id,
  hostId,
  type: "temperature",
  severity,
  message,
  startedAt: new Date("2026-12-06T08:00:00Z"),
  resolvedAt: null,
});

describe("Kuma push URL handling", () => {
  it("splits a pasted push URL into base and token, dropping Kuma's query string", () => {
    expect(splitKumaPushUrl(`https://kuma.example.org/api/push/${TOKEN}?status=up&msg=OK&ping=`)).toEqual({
      base: "https://kuma.example.org/api/push/",
      token: TOKEN,
    });
    expect(splitKumaPushUrl(`https://example.org/status/api/push/${TOKEN}/`)).toEqual({
      base: "https://example.org/status/api/push/",
      token: TOKEN,
    });
    expect(splitKumaPushUrl("https://kuma.example.org/api/push/")).toEqual({ base: "https://kuma.example.org/api/push/", token: null });
    expect(splitKumaPushUrl("https://kuma.example.org/api/status-page/x")).toBeNull();
    expect(splitKumaPushUrl("not a url")).toBeNull();
  });

  it("builds status, msg and ping, flattens newlines and caps msg at 250 chars", () => {
    const url = new URL(kumaPushUrl("https://kuma.example.org/api/push/", TOKEN, "down", `line1\nline2 ${"x".repeat(400)}`));
    expect(url.pathname).toBe(`/api/push/${TOKEN}`);
    expect(url.searchParams.get("status")).toBe("down");
    expect(url.searchParams.get("msg")).toMatch(/^line1 line2 x+$/);
    expect(url.searchParams.get("msg")!.length).toBe(250);
    expect(url.searchParams.get("ping")).toBe("");
  });

  it("the kuma adapter sends no body and no secret header; a test pushes up", () => {
    const adapter = getNotificationAdapter("kuma");
    const channel = { id: 1, name: "Kuma", type: "kuma" as const, url: "https://kuma.example.org/api/push/", secret: TOKEN, enabled: true };
    const payload = { event: "test" as const, alertId: null, hostId: "local", hostLabel: "PiDeck Hub", alertType: "test", severity: "info" as const, message: "Test", timestamp: "2026-12-06T08:00:00.000Z" };
    const req = adapter.buildRequest(channel, payload);
    expect(req.body).toBe("");
    expect(JSON.stringify(req.headers)).not.toContain(TOKEN);
    const url = new URL(adapter.buildUrl!(channel, payload));
    expect(url.searchParams.get("status")).toBe("up");
    expect(url.searchParams.get("msg")).toBe("Test");
  });

  it("state message: OK, quiet count, up to three alerts named by host label, then +N more", () => {
    const label = (id: string) => id.toUpperCase();
    expect(kumaStateMessage([], 0, label)).toBe("OK: no open alerts");
    expect(kumaStateMessage([], 2, label)).toBe("OK: no open alerts (2 in quiet windows)");
    expect(kumaStateMessage([alert(1, "pi5", "Temperature above 70 °C (81.2 °C)")], 0, label)).toBe("1 open alert: PI5: Temperature above 70 °C (81.2 °C)");
    const four = [alert(1, "a", "m1"), alert(2, "b", "m2"), alert(3, "c", "m3"), alert(4, "d", "m4")];
    expect(kumaStateMessage(four, 1, label)).toBe("4 open alerts: A: m1; B: m2; C: m3; +1 more (1 in quiet windows)");
  });
});

describe("Kuma state pushes", () => {
  it("pushes down/up to a live receiver, records only changes, honours quiet windows, and never reaches event dispatch", async () => {
    const hits: URL[] = [];
    let failWith: number | null = null;
    const port = await startServer((req, res) => {
      hits.push(new URL(req.url ?? "/", `http://${LOOP_V4}`));
      res.statusCode = failWith ?? 200;
      res.end(failWith ? "nope" : '{"ok":true}');
    });

    const store = memoryNotificationStore();
    const channel = await store.createChannel(
      { name: "Kuma", type: "kuma", url: `http://${LOOP_V4}:${port}/api/push/`, secret: TOKEN, enabled: true },
      new Date("2026-12-06T08:00:00Z"),
    );
    // A webhook channel too, to prove state pushes skip it and events skip Kuma.
    await store.createChannel({ name: "Hook", type: "webhook", url: `http://${LOOP_V4}:${port}/hook`, secret: null, enabled: true }, new Date("2026-12-06T08:00:00Z"));

    let quietHost: string | null = null;
    const logs: string[] = [];
    const dispatcher = createNotificationDispatcher({
      store,
      now: () => new Date("2026-12-06T08:01:00Z"),
      egressOptions: () => ({ allowPrivate: true, allowLoopback: true }),
      loadQuietWindows: async () => (quietHost ? [{ id: 1, hostId: quietHost, startsAt: new Date("2026-12-06T07:00:00Z"), endsAt: new Date("2026-12-06T09:00:00Z") }] : []),
      retryDelaysMs: [0, 0],
      logger: { info: () => {}, warn: (m: string) => void logs.push(m), error: (m: string) => void logs.push(m) },
    });
    const label = (id: string) => `${id} (label)`;
    const kumaRows = () => store.deliveries.filter((d) => d.channelId === channel.id);

    // 1. All clear → up, one row.
    await dispatcher.pushState([], label);
    expect(hits).toHaveLength(1);
    expect(hits[0].pathname).toBe(`/api/push/${TOKEN}`);
    expect(hits[0].searchParams.get("status")).toBe("up");
    expect(hits[0].searchParams.get("msg")).toBe("OK: no open alerts");
    expect(kumaRows()).toHaveLength(1);
    expect(kumaRows()[0]).toMatchObject({ event: "state", hostId: "fleet", alertType: "ok", status: "sent", httpStatus: 200 });

    // 2. Same state again → pushed (heartbeat), not recorded.
    await dispatcher.pushState([], label);
    expect(hits).toHaveLength(2);
    expect(kumaRows()).toHaveLength(1);

    // 3. An alert opens → down with the host label; recorded.
    const hot = alert(7, "pi5", "Temperature above 70 °C (75.0 °C)", "critical");
    await dispatcher.pushState([hot], label);
    expect(hits[2].searchParams.get("status")).toBe("down");
    expect(hits[2].searchParams.get("msg")).toBe("1 open alert: pi5 (label): Temperature above 70 °C (75.0 °C)");
    expect(kumaRows()).toHaveLength(2);
    expect(kumaRows()[1]).toMatchObject({ alertType: "1 open" });

    // 4. Same alert, new message (temperature moved) → pushed, not recorded.
    await dispatcher.pushState([{ ...hot, message: "Temperature above 70 °C (78.0 °C)" }], label);
    expect(hits[3].searchParams.get("msg")).toContain("78.0");
    expect(kumaRows()).toHaveLength(2);

    // 5. The host enters a quiet window → up, "(1 in quiet windows)", recorded.
    quietHost = "pi5";
    await dispatcher.pushState([hot], label);
    expect(hits[4].searchParams.get("status")).toBe("up");
    expect(hits[4].searchParams.get("msg")).toBe("OK: no open alerts (1 in quiet windows)");
    expect(kumaRows()).toHaveLength(3);
    quietHost = null;

    // 6. Kuma fails: the first failure is recorded and logged once, the next is not; recovery is recorded.
    failWith = 500;
    await dispatcher.pushState([hot], label); // also a status change (down)
    await dispatcher.pushState([hot], label);
    expect(kumaRows().filter((d) => d.status === "failed")).toHaveLength(1);
    expect(logs.filter((l) => l.includes(`channel=${channel.id}`))).toHaveLength(1);
    failWith = null;
    await dispatcher.pushState([hot], label);
    expect(kumaRows().at(-1)).toMatchObject({ status: "sent" });

    // 7. Per-event dispatch never calls the Kuma URL; the webhook got none of the state pushes.
    const before = hits.length;
    await dispatcher.dispatchAlert("opened", hot, "pi5 (label)");
    const after = hits.slice(before);
    expect(after.map((u) => u.pathname)).toEqual(["/hook"]);
    expect(hits.slice(0, before).every((u) => u.pathname.startsWith("/api/push/"))).toBe(true);

    // 8. The token never appears in a delivery row or a log line.
    expect(JSON.stringify(store.deliveries)).not.toContain(TOKEN);
    expect(logs.join("\n")).not.toContain(TOKEN);
  });

  it("does nothing (no quiet-window query, no request) without an enabled Kuma channel", async () => {
    const store = memoryNotificationStore();
    await store.createChannel({ name: "Kuma off", type: "kuma", url: "https://kuma.example.org/api/push/", secret: TOKEN, enabled: false }, new Date());
    let quietQueries = 0;
    let sends = 0;
    const dispatcher = createNotificationDispatcher({
      store,
      loadQuietWindows: async () => {
        quietQueries++;
        return [];
      },
      send: async () => {
        sends++;
        return { ok: true, status: 200, error: null, retryable: false };
      },
      logger: quietLogger,
    });
    expect(await dispatcher.pushState([alert(1, "pi5", "hot")])).toEqual([]);
    expect(quietQueries).toBe(0);
    expect(sends).toBe(0);
  });
});

describe("Kuma channel routes", () => {
  async function app() {
    const store = memoryNotificationStore();
    const dispatcher = createNotificationDispatcher({
      store,
      loadQuietWindows: async () => [],
      send: async () => ({ ok: true, status: 200, error: null, retryable: false }),
      logger: quietLogger,
    });
    const a = express();
    a.use(express.json());
    registerNotificationRoutes(a, (_req, _res, next) => next(), { store, dispatcher });
    const port = await startServer(a);
    const base = `http://${LOOP_V4}:${port}/api/notifications/channels`;
    const call = (method: string, path: string, body?: unknown) =>
      fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { store, call };
  }

  it("moves the token from the pasted URL into the masked secret and never returns it", async () => {
    const { store, call } = await app();
    const res = await call("POST", "", { name: "Kuma", type: "kuma", url: `https://kuma.example.org/api/push/${TOKEN}?status=up&msg=OK&ping=` });
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    const { channel } = JSON.parse(text) as { channel: { id: number; url: string; hasSecret: boolean; type: string } };
    expect(channel).toMatchObject({ type: "kuma", url: "https://kuma.example.org/api/push/", hasSecret: true });
    expect((await store.getChannel(channel.id))!.secret).toBe(TOKEN);
    expect(await (await call("GET", "")).text()).not.toContain(TOKEN);
    expect(JSON.stringify(toChannelView((await store.getChannel(channel.id))!))).not.toContain(TOKEN);
  });

  it("accepts the token in the secret field, and refuses a URL without a token or outside /api/push", async () => {
    const { call } = await app();
    expect((await call("POST", "", { name: "K", type: "kuma", url: "https://kuma.example.org/api/push/", secret: TOKEN })).status).toBe(201);
    const noToken = await call("POST", "", { name: "K", type: "kuma", url: "https://kuma.example.org/api/push/" });
    expect(noToken.status).toBe(400);
    expect(((await noToken.json()) as { message: string }).message).toMatch(/push token/);
    const notPush = await call("POST", "", { name: "K", type: "kuma", url: "https://kuma.example.org/dashboard/12" });
    expect(notPush.status).toBe(400);
    expect(((await notPush.json()) as { message: string }).message).toMatch(/push URL/);
    // The egress rules still apply to the base: plain HTTP to a public host is refused.
    expect((await call("POST", "", { name: "K", type: "kuma", url: `http://kuma.example.org/api/push/${TOKEN}` })).status).toBe(400);
  });

  it("updates: a new pasted URL replaces the token, a rename keeps it, switching type requires a push URL", async () => {
    const { store, call } = await app();
    const created = (await (await call("POST", "", { name: "Kuma", type: "kuma", url: `https://kuma.example.org/api/push/${TOKEN}` })).json()) as { channel: { id: number } };
    const id = created.channel.id;

    expect((await call("PUT", `/${id}`, { name: "Kuma renamed" })).status).toBe(200);
    expect((await store.getChannel(id))!.secret).toBe(TOKEN);

    const put = await call("PUT", `/${id}`, { url: "https://kuma2.example.org/api/push/newTokenXYZ?status=up" });
    expect(put.status).toBe(200);
    expect(await put.text()).not.toContain("newTokenXYZ");
    expect(await store.getChannel(id)).toMatchObject({ url: "https://kuma2.example.org/api/push/", secret: "newTokenXYZ" });

    // Editing with the stored base URL (what the form shows) keeps the token.
    expect((await call("PUT", `/${id}`, { url: "https://kuma2.example.org/api/push/" })).status).toBe(200);
    expect((await store.getChannel(id))!.secret).toBe("newTokenXYZ");
    // Clearing the secret of a Kuma channel is refused.
    expect((await call("PUT", `/${id}`, { secret: null })).status).toBe(400);

    const hook = (await (await call("POST", "", { name: "Hook", type: "webhook", url: "https://hooks.example.org/a" })).json()) as { channel: { id: number } };
    expect((await call("PUT", `/${hook.channel.id}`, { type: "kuma" })).status).toBe(400);
  });
});
