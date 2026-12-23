import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../server/storage", () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
  storage: {
    getUserByUsername: vi.fn(async () => undefined),
    updateUser: vi.fn(async () => undefined),
  },
  adminPasswordIsDefault: vi.fn(() => false),
  markAdminPasswordChanged: vi.fn(),
}));

import { registerRoutes } from "../../server/routes";

let server: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  server = await registerRoutes(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("hub /api auth barrier (AUTHZ-001)", () => {
  it("removes __loginBypass and requireAuthUnlessLogin from server/routes.ts", () => {
    const src = [
      "server/routes.ts",
      "server/routes/apps.ts",
      "server/routes/cron.ts",
      "server/routes/auth.ts",
      "server/routes/hosts.ts",
      "server/routes/notifications.ts",
    ].map((f) => fs.readFileSync(path.resolve(f), "utf8")).join("\n");
    expect(src).not.toContain("__loginBypass");
    expect(src).not.toContain("requireAuthUnlessLogin");
  });

  it("returns 401 for unauthenticated /api/auth/login* and /api/auth/firebase-login* prefix lookalikes", async () => {
    for (const [method, p] of [
      ["GET", "/api/auth/login-extra"],
      ["POST", "/api/auth/login-extra"],
      ["POST", "/api/auth/firebase-login-extra"],
      ["GET", "/api/does-not-exist"],
    ] as const) {
      const res = await fetch(base + p, { method });
      expect(res.status, `${method} ${p}`).toBe(401);
    }

    // Exact public auth endpoints remain reachable as expected
    expect((await fetch(base + "/api/auth/login")).status).toBe(405);
    expect((await fetch(base + "/api/auth/firebase-login")).status).toBe(405);
    expect((await fetch(base + "/api/auth/me")).status).toBe(200);
  });

  it("omits X-PiDeck-Instance PID header and unauthenticated maintenance state (API-006)", async () => {
    const res = await fetch(base + "/api/auth/me");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-pideck-instance")).toBeNull();
    const body = await res.json();
    expect(body).toMatchObject({ authenticated: false });
    expect(body).not.toHaveProperty("maintenance");
  });
});

describe("privileged hub route authz (AUTHZ-002)", () => {
  it("passes requireAuth directly on privileged routes and removes duplicate GET /api/pm2/processes", () => {
    const src = [
      "server/routes.ts",
      "server/routes/apps.ts",
      "server/routes/cron.ts",
      "server/routes/auth.ts",
      "server/routes/hosts.ts",
      "server/routes/notifications.ts",
    ].map((f) => fs.readFileSync(path.resolve(f), "utf8")).join("\n");
    expect(src).not.toMatch(/app\.get\(["']\/api\/pm2\/processes["']/);
    for (const pattern of [
      /app\.post\(["']\/api\/system\/update["'],\s*requireAuth,/,
      /app\.get\(["']\/api\/system\/update["'],\s*requireAuth,/,
      /app\.get\(["']\/api\/reboot-check["'],\s*requireAuth,/,
      /app\.post\(["']\/api\/docker\/containers\/:id\/restart["'],\s*requireAuth,/,
      /app\.post\(["']\/api\/docker\/containers\/:id\/stop["'],\s*requireAuth,/,
      /app\.post\(["']\/api\/docker\/containers\/:id\/start["'],\s*requireAuth,/,
      /app\.post\(`\/api\/pm2\/processes\/:name\/\$\{action\}`,\s*requireAuth,/,
      /app\.get\(["']\/api\/cron\/jobs["'],\s*requireAuth,/,
      /app\.post\(["']\/api\/cron\/run["'],\s*requireAuth,/,
    ]) {
      expect(src).toMatch(pattern);
    }
  });

  it("rejects unauthenticated requests to privileged routes with 401", async () => {
    for (const [method, p] of [
      ["POST", "/api/system/update"],
      ["GET", "/api/system/update"],
      ["GET", "/api/reboot-check"],
      ["POST", "/api/docker/containers/abc/restart"],
      ["POST", "/api/docker/containers/abc/stop"],
      ["POST", "/api/docker/containers/abc/start"],
      ["POST", "/api/pm2/processes/demo/restart"],
      ["POST", "/api/pm2/processes/demo/stop"],
      ["GET", "/api/cron/jobs"],
      ["POST", "/api/cron/run"],
      ["GET", "/api/alert-policies"],
      ["PUT", "/api/alert-policies"],
      ["GET", "/api/quiet-windows"],
      ["POST", "/api/quiet-windows"],
      ["DELETE", "/api/quiet-windows/1"],
      ["GET", "/api/inventory"],
      ["POST", "/api/diagnostics/bundle"],
    ] as const) {
      const res = await fetch(base + p, { method });
      expect(res.status, `${method} ${p}`).toBe(401);
    }
  });
});

describe("APP_PASSWORD-only login lockout (LOGIC-003)", () => {
  it("locks out after 5 wrong passwords even when no DB admin row exists", async () => {
    const prev = process.env.APP_PASSWORD;
    process.env.APP_PASSWORD = "correct-bootstrap-password";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (let i = 0; i < 5; i++) {
        const res = await fetch(base + "/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: "wrong-password" }),
        });
        expect(res.status, `attempt ${i + 1}`).toBe(401);
      }
      const locked = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "wrong-password" }),
      });
      expect(locked.status).toBe(403);
    } finally {
      warn.mockRestore();
      if (prev === undefined) delete process.env.APP_PASSWORD;
      else process.env.APP_PASSWORD = prev;
    }
  });
});
