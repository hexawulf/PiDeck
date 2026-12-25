// What reaches the audit log through the real routes (marker values), and /api/audit itself.
import fs from "node:fs";
import net from "node:net";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcrypt";
import express from "express";
import session from "express-session";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewAuditRow } from "../../server/services/audit-store";

const h = vi.hoisted(() => ({ rows: [] as unknown[], broken: false, hash: "", cron: [] as { command: string }[] }));
vi.mock("../../server/services/audit", async (original) => {
  const real = await original<typeof import("../../server/services/audit")>();
  return {
    ...real,
    audit: real.createAudit({
      store: { add: async (r) => { if (h.broken) throw new Error("db down"); h.rows.push(...r); }, prune: async () => {}, page: async () => [], count: async () => 0 },
      keepDays: () => 365,
    }),
  };
});
vi.mock("../../server/storage", () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
  storage: { getUserByUsername: vi.fn(async () => ({ id: 1, username: "admin", password_hash: h.hash })) },
  adminPasswordIsDefault: () => false,
  markAdminPasswordChanged: vi.fn(),
}));
vi.mock("../../server/services/system", () => ({
  Pm2ActionError: class extends Error { status = 404; },
  SystemService: { restartDockerContainer: vi.fn(async () => {}), stopDockerContainer: vi.fn(async () => { throw new Error("MARKER-error-text"); }), startDockerContainer: vi.fn(async () => {}), pm2Action: vi.fn(async () => {}) },
}));
vi.mock("../../server/services/cron", async (original) => ({
  ...(await original<typeof import("../../server/services/cron")>()),
  readCrontab: vi.fn(async () => h.cron),
  runCronEntry: vi.fn(async () => ({ state: "done", exitCode: 0, output: "MARKER-output" })),
}));
vi.mock("../../server/services/firebase-auth", () => ({ getFirebasePublicConfig: () => null, verifyFirebaseLogin: vi.fn(async () => { throw Object.assign(new Error("bad token MARKER-idtoken"), { status: 401 }); }) }));

import { audit } from "../../server/services/audit";
import { keepPeerAddress } from "../../server/middleware/audit-actor";
import { registerAppActionRoutes } from "../../server/routes/apps";
import { registerAuditRoutes } from "../../server/routes/audit";
import { rateLimitLogin } from "../../server/middleware/rateLimitLogin";
import { createChangePasswordHandler, registerAuthRoutes } from "../../server/routes/auth";
import { registerCronRoutes } from "../../server/routes/cron";
import { registerNotificationRoutes } from "../../server/routes/notifications";
import { memoryNotificationStore } from "../../server/services/notifications/store";
import { auditResponseSchema } from "@shared/api-schemas";

const PASSWORD = "Right-password-1";
let server: Server;
let base = "";
let cookie = "";
let log: string[] = [];
let slow = false;
const stored = Array.from({ length: 70 }, (_, i) => ({ id: 70 - i, at: new Date(Date.UTC(2026, 11, 24, 8, 0) - i * 60_000), actor: i ? "user 1" : "=cmd|' /C calc'!A0", action: "docker.restart", target: "nginx", result: "ok", address: "198.51.100.7" }));
const page = vi.fn(async (_f: unknown, before: { id: number } | null, limit: number) => stored.filter((r) => !before || r.id < before.id).slice(0, limit));

beforeAll(async () => {
  h.hash = await bcrypt.hash(PASSWORD, 4);
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use((_req, res, next) => (slow ? setTimeout(next, 150) : next())); // as the session lookup in the database
  app.use(session({ secret: "x".repeat(32), resave: false, saveUninitialized: false }));
  const requireAuth = registerAuthRoutes(app, { historyHours: 24, rollupDays: 90 } as Parameters<typeof registerAuthRoutes>[1]);
  app.post("/api/auth/change-password", requireAuth, rateLimitLogin, createChangePasswordHandler()); // as in server/routes.ts
  registerAppActionRoutes(app, requireAuth);
  registerCronRoutes(app, requireAuth);
  registerNotificationRoutes(app, requireAuth, { store: memoryNotificationStore() } as never);
  registerAuditRoutes(app, requireAuth, { store: { page, count: async () => stored.length }, now: () => Date.UTC(2026, 11, 24) });
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  keepPeerAddress(server); // as in server/hub.ts
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cookie = (await send("POST", "/api/auth/login", { password: PASSWORD })).headers.get("set-cookie")!.split(";")[0];
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(async () => {
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void log.push(a.map(String).join(" ")));
  await audit.settled();
  h.rows.length = 0;
  h.broken = false;
  log = [];
});
const send = (method: string, path: string, body?: unknown, ip = "198.51.100.7") =>
  fetch(base + path, { method, headers: { "content-type": "application/json", "x-forwarded-for": ip, cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
const rows = async () => { await audit.settled(); return h.rows as NewAuditRow[]; };

describe("what the entries hold", () => {
  it("no password, token, request body, URL, argument, error text or output", async () => {
    h.cron = [{ command: "TOKEN=MARKER-env /opt/backup.sh --password MARKER-arg https://hc.example.org/MARKER-url" }];
    await send("POST", "/api/auth/login", { password: "MARKER-password" }, "203.0.113.9");
    await send("POST", "/api/auth/firebase-login", { idToken: "MARKER-idtoken" }, "203.0.113.10");
    expect((await send("POST", "/api/cron/run", { command: h.cron[0].command })).status).toBe(200);
    expect((await send("POST", "/api/cron/run", { command: "curl MARKER-rejected" })).status).toBe(403);
    expect((await send("POST", "/api/docker/containers/nginx/stop")).status).toBe(500);
    expect((await send("POST", `/api/docker/containers/${encodeURIComponent("https://u:MARKER-pw@example.com/MARKER-path")}/restart`)).status).toBe(200);
    expect((await send("POST", "/api/notifications/channels", { name: "MARKER-name", type: "webhook", url: "https://hooks.example.org/MARKER-hook", secret: "MARKER-secret", enabled: true })).status).toBe(201);
    const all = await rows();
    expect(JSON.stringify(all)).not.toContain("MARKER");
    expect(JSON.stringify(all)).not.toContain("://");
    expect(all.map((r) => [r.action, r.target, r.result, r.actor, r.address])).toEqual([
      ["auth.sign-in", "password", "invalid_password", null, "203.0.113.9"],
      ["auth.sign-in", "google", "rejected", null, "203.0.113.10"],
      ["cron.run", "/opt/backup.sh", "exit:0", "user 1", "198.51.100.7"],
      ["cron.run", "not in the crontab", "rejected", "user 1", "198.51.100.7"],
      ["docker.stop", "nginx", "error", "user 1", "198.51.100.7"],
      ["docker.restart", "[URL]", "ok", "user 1", "198.51.100.7"],
      ["notification-channel.create", "id=1 type=webhook", "ok", "user 1", "198.51.100.7"],
    ]);
  });
  it("sign-ins refused by the limit count as failed ones", async () => {
    for (let i = 0; i < 12; i++) await send("POST", "/api/auth/login", { password: "wrong" }, "203.0.113.50");
    const results = (await rows()).map((r) => r.result);
    expect(results.length).toBeLessThanOrEqual(10);
    expect(log.filter((l) => l.includes("[audit] rate-limit result=429 ip=203.0.113.50 path=/api/auth/login"))).toHaveLength(2);
  });
  it("a password change refused by the limit is the signed-in user's", async () => {
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await send("POST", "/api/auth/change-password", { currentPassword: "wrong", newPassword: "x" }, "203.0.113.78")).status);
    expect(statuses.at(-1)).toBe(429);
    expect((await rows()).at(-1)).toMatchObject({ action: "auth.password-change", result: "rate-limited", actor: "user 1", address: "203.0.113.78" });
  });
  it("who hangs up right away still leaves the address", async () => {
    slow = true;
    const { port } = new URL(base);
    const socket = net.connect(Number(port), "127.0.0.1", () => {
      const body = "{}";
      socket.write(`POST /api/docker/containers/nginx/restart HTTP/1.1\r\nhost: x\r\ncookie: ${cookie}\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n${body}`);
      setTimeout(() => socket.destroy(), 40);
    });
    await new Promise((r) => setTimeout(r, 60));
    // Gone as soon as the connection is accepted, before the request is read.
    for (let i = 0; i < 5; i++) {
      const early = net.connect(Number(port), "127.0.0.1", () => {
        early.write(`POST /api/docker/containers/web/restart HTTP/1.1\r\nhost: x\r\ncookie: ${cookie}\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n{}`);
      });
      server.once("connection", () => early.resetAndDestroy());
      await new Promise((r) => setTimeout(r, 60));
    }
    await vi.waitFor(async () => expect((await rows()).length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 300));
    slow = false;
    expect(new Set((await rows()).map((r) => r.address))).toEqual(new Set(["127.0.0.1"]));
  });
  it("with the database down the action still works and the line is written", async () => {
    h.broken = true;
    expect((await send("POST", "/api/docker/containers/nginx/restart")).status).toBe(200);
    expect(await rows()).toEqual([]);
    expect(log).toContain("[audit] docker action=restart container=nginx result=ok user=1 ip=198.51.100.7");
  });
});

describe("/api/audit", () => {
  it("needs a session", async () => {
    for (const p of ["", ".csv", ".ndjson"]) expect((await fetch(`${base}/api/audit${p}`)).status).toBe(401);
  });
  it("pages, and refuses filters it doesn't know", async () => {
    const first = auditResponseSchema.parse(await (await send("GET", "/api/audit")).json());
    expect(first).toMatchObject({ total: 70 });
    const second = auditResponseSchema.parse(await (await send("GET", `/api/audit?before=${first.next}`)).json());
    expect([...first.items, ...second.items].map((i) => i.id)).toEqual(stored.map((s) => s.id));
    expect(second).toMatchObject({ next: null, total: null });
    for (const bad of ["area=x", "result=x", "q=", `q=${"a".repeat(101)}`, "q=%00", "from=1", "from=0000-01-01T00:00:00Z", "before=a", "before=999999999999999-1", "limit=500", "order=asc"]) expect((await send("GET", `/api/audit?${bad}`)).status, bad).toBe(400);
  });
  it("exports CSV with formulas made harmless, and NDJSON", async () => {
    const csv = (await (await send("GET", "/api/audit.csv")).text()).split("\r\n");
    expect(csv[0]).toBe("time,actor,action,target,result,address");
    expect(csv[1]).toBe("2026-12-24T08:00:00.000Z,'=cmd|' /C calc'!A0,docker.restart,nginx,ok,198.51.100.7");
    expect(csv).toHaveLength(72);
    const res = await send("GET", "/api/audit.ndjson?area=docker");
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const lines = (await res.text()).trimEnd().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(70);
    expect(Object.keys(lines[0])).toEqual(["at", "actor", "action", "target", "result", "address"]);
    expect(page).toHaveBeenLastCalledWith({ area: "docker" }, expect.anything(), expect.any(Number));
  });
  it("no route changes or deletes an entry", async () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) for (const p of ["/api/audit", "/api/audit/1", "/api/audit.csv"]) expect((await send(m, p)).status, `${m} ${p}`).toBe(404);
    const store = fs.readFileSync("server/services/audit-store.ts", "utf8");
    expect(store.match(/\.(delete|update)\(/g)).toEqual([".delete("]); // the retention, called only by audit()
    const users = fs.readdirSync("server", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && fs.readFileSync(`server/${f}`, "utf8").includes("auditEvents"));
    expect(users).toEqual(["services/audit-store.ts"]);
  });
});
