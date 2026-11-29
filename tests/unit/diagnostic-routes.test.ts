import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireSameOrigin } from "../../server/middleware/sameOrigin";
import { registerDiagnosticRoutes } from "../../server/routes/diagnostics";

const host = { id: "agent", label: "Agent", local: false, status: "online" as const, version: "2.14.1", lastSeen: "2026-11-29T00:00:00.000Z", history: "ok" as const, logs: true, services: true, protocolVersion: 1, capabilities: { sample: true, logs: true, services: true, paths: true }, platform: { os: "Linux", kernel: "6.1", architecture: "arm64" } };
const readLogs = vi.fn(async () => ({ source: "file_project", lines: ["token=route-canary-secret"], truncated: false }));
let server: Server;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use("/api", requireSameOrigin());
  app.use(express.json());
  registerDiagnosticRoutes(app, (req, res, next) => req.headers.authorization === "Bearer test" ? next() : res.status(401).json({ message: "Authentication required" }), {
    hostHub: { has: (id) => id === "agent", snapshot: () => [{ ...host, local: true, id: "local" }, host], proxy: vi.fn() } as never,
    alerts: { listRecent: async () => [{ id: 1, hostId: "agent", type: "temperature", severity: "warning", message: "not included", startedAt: new Date("2026-11-29T00:00:00Z"), resolvedAt: null }] } as never,
    lastSample: new Map([ ["agent", { at: "2026-11-29T00:00:00Z", cpu: 1, memory: 2, temperature: 3, diskUsage: 4, diskReadKBs: 5, diskWriteKBs: 6, rxKBs: 7, txKBs: 8 }] ]),
  }, { now: () => Date.parse("2026-11-29T00:01:00Z"), readLogs });
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const post = (body: unknown, { auth = true, origin = base } = {}) => fetch(base + "/api/diagnostics/bundle", {
  method: "POST",
  headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...(auth ? { authorization: "Bearer test" } : {}) },
  body: JSON.stringify(body),
});

describe("POST /api/diagnostics/bundle", () => {
  it("requires authentication, JSON schema bounds, and same-origin", async () => {
    expect((await post({ hostId: "agent" }, { auth: false })).status).toBe(401);
    expect((await post({ hostId: "agent" }, { origin: "https://attacker.example" })).status).toBe(403);
    expect((await post({ hostId: "agent", lines: 51 })).status).toBe(400);
    expect((await post({ hostId: "unknown" })).status).toBe(404);
  });

  it("returns only allowlisted metadata and fetches logs only after explicit opt-in", async () => {
    const withoutLogs = await post({ hostId: "agent" });
    expect(withoutLogs.status).toBe(200);
    const first = await withoutLogs.text();
    expect(first).not.toContain("not included");
    expect(first).not.toContain("route-canary-secret");
    expect(readLogs).not.toHaveBeenCalled();
    const withLogs = await post({ hostId: "agent", includeLogs: true, lines: 5, hours: 2 });
    expect(withLogs.headers.get("content-disposition")).toContain("pideck-diagnostic-agent.json");
    expect(await withLogs.text()).not.toContain("route-canary-secret");
    expect(readLogs).toHaveBeenCalledWith(expect.anything(), "agent", 5);
  });
});
