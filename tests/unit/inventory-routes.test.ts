import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerInventoryRoutes } from "../../server/routes/inventory";
import { createInventorySnapshot, memoryInventoryStore } from "../../server/services/fleet-inventory";
import type { HostSummary } from "../../server/hosts";

const host = (version: string): HostSummary => ({
  id: "agent", label: "Agent", local: false, status: "online", version, lastSeen: null, history: "ok", logs: true, services: true,
  protocolVersion: 1, capabilities: { sample: true, logs: true, services: true, paths: true }, platform: { os: "Linux", kernel: "6.1", architecture: "arm64" },
});

let server: Server;
let base = "";
beforeAll(async () => {
  const store = memoryInventoryStore([
    createInventorySnapshot(host("2.14.1"), null, new Date("2026-11-28T00:00:00Z")),
    createInventorySnapshot(host("3.0.0"), [{ unit: "sshd.service", user: false, listed: true }], new Date("2026-11-29T00:00:00Z")),
  ]);
  const app = express();
  registerInventoryRoutes(app, (req, res, next) => req.headers.authorization === "Bearer test" ? next() : res.status(401).json({ message: "Authentication required" }), store);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("GET /api/inventory", () => {
  it("requires auth and returns latest snapshot plus drift fields", async () => {
    expect((await fetch(base + "/api/inventory")).status).toBe(401);
    const res = await fetch(base + "/api/inventory", { headers: { authorization: "Bearer test" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ retentionDays: 30, hosts: [{ hostId: "agent", previousAt: "2026-11-28T00:00:00.000Z", changedFields: expect.arrayContaining(["version", "services"]) }] });
  });
});
