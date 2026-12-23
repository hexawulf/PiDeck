// POST /api/auth/login against the real route, limiter and lockout.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcrypt";
import express from "express";
import session from "express-session";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ hash: "", reads: 0, onRead: (_n: number) => {} }));
vi.mock("../../server/storage", () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
  storage: {
    getUserByUsername: vi.fn(async () => {
      db.onRead(++db.reads);
      return { id: 1, username: "admin", password_hash: db.hash };
    }),
  },
  adminPasswordIsDefault: () => false,
  markAdminPasswordChanged: vi.fn(),
}));
import { registerAuthRoutes } from "../../server/routes/auth";

const OLD = "Old-password-1";
let server: Server;
let base = "";
let client = 0;
const sessions = new session.MemoryStore();

beforeAll(async () => {
  db.hash = await bcrypt.hash(OLD, 10);
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(session({ secret: "x".repeat(32), store: sessions, resave: false, saveUninitialized: false }));
  const requireAuth = registerAuthRoutes(app, { historyHours: 24, rollupDays: 90 } as Parameters<typeof registerAuthRoutes>[1]);
  app.get("/api/private", requireAuth, (_req, res) => res.json({ ok: true }));
  await new Promise<void>((resolve) => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
afterEach(() => {
  vi.unstubAllEnvs();
  db.reads = 0;
  db.onRead = () => {};
});

/** Every call comes from another address, so the per-address limits stay out of the way. */
const login = (password: string) =>
  fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${++client}` },
    body: JSON.stringify({ password }),
  });
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const privateStatus = async (cookie: string) => (await fetch(`${base}/api/private`, { headers: { cookie } })).status;

describe("POST /api/auth/login", () => {
  it("signs in with the right password", async () => {
    const res = await login(OLD);
    expect(res.status).toBe(200);
    expect(await privateStatus(cookieOf(res))).toBe(200);
  });

  it("caps password checks that run at the same time, whatever the address (API-005)", async () => {
    const statuses = await Promise.all(Array.from({ length: 20 }, () => login("wrong").then((r) => r.status)));
    expect(statuses.filter((s) => s === 401).length).toBeGreaterThan(0);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect((await login(OLD)).status).toBe(200); // and it recovers
  });

  it("refuses a sign-in whose password was changed while it ran (AUTHN-003)", async () => {
    const before = db.hash;
    db.onRead = (n) => { if (n === 2) db.hash = "changed-meanwhile"; };
    const res = await login(OLD);
    db.hash = before;
    expect(res.status).toBe(401);
    expect(await privateStatus(cookieOf(res))).toBe(401);
  });

  it("a new APP_PASSWORD ends the sessions opened with the old one (AUTHN-003)", async () => {
    vi.stubEnv("APP_PASSWORD", "first-bootstrap");
    vi.stubEnv("SESSION_SECRET", "s".repeat(32));
    const res = await login("first-bootstrap");
    const cookie = cookieOf(res);
    expect(await privateStatus(cookie)).toBe(200);
    expect(JSON.stringify((sessions as unknown as { sessions: object }).sessions)).not.toContain("first-bootstrap");
    vi.stubEnv("APP_PASSWORD", "second-bootstrap");
    expect(await privateStatus(cookie)).toBe(401);
  });
});
