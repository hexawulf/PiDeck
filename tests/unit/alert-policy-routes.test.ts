import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../server/services/alert-policies", () => ({
  getAlertPolicy: vi.fn(async () => ({ temperatureThreshold: 70, temperatureResolveAt: 67, temperatureOpenSamples: 2, diskThreshold: 90, diskResolveAt: 85, diskOpenSamples: 2 })),
  saveAlertPolicy: vi.fn(async (value) => value),
  activeQuietWindows: vi.fn(async () => []),
  deleteQuietWindow: vi.fn(async (id: number) => id === 7),
  createQuietWindow: vi.fn(async ({ hostId, durationMinutes }, at) => ({ id: 1, hostId: hostId ?? null, startsAt: at, endsAt: new Date(at.getTime() + durationMinutes * 60_000) })),
}));

import { requireSameOrigin } from "../../server/middleware/sameOrigin";
import { registerAlertPolicyRoutes } from "../../server/routes/alert-policies";
import { createQuietWindow, deleteQuietWindow, saveAlertPolicy } from "../../server/services/alert-policies";

let server: Server;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use("/api", requireSameOrigin());
  app.use(express.json());
  registerAlertPolicyRoutes(app, (req, res, next) => req.headers.authorization === "Bearer test" ? next() : res.status(401).json({ message: "Authentication required" }), { has: (id) => id === "agent" }, () => Date.parse("2026-11-29T00:00:00Z"));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const send = async (path: string, method = "GET", body?: unknown, origin = base, auth = true) => fetch(base + path, {
  method,
  headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(origin ? { origin } : {}), ...(auth ? { authorization: "Bearer test" } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

describe("alert policy and quiet-window routes", () => {
  it("requires authentication and same-origin on policy updates", async () => {
    expect((await send("/api/alert-policies", "GET", undefined, base, false)).status).toBe(401);
    expect((await send("/api/alert-policies", "PUT", {}, "https://attacker.example")).status).toBe(403);
  });

  it("validates bounded policies before persistence", async () => {
    const invalid = await send("/api/alert-policies", "PUT", { temperatureThreshold: 200 });
    expect(invalid.status).toBe(400);
    expect(saveAlertPolicy).not.toHaveBeenCalled();
    const validBody = { temperatureThreshold: 72, temperatureResolveAt: 67, temperatureOpenSamples: 2, diskThreshold: 95, diskResolveAt: 90, diskOpenSamples: 3 };
    const valid = await send("/api/alert-policies", "PUT", validBody);
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual(validBody);
    expect(saveAlertPolicy).toHaveBeenCalledWith(validBody);
  });

  it("ends a quiet window early (LOGIC-004)", async () => {
    expect((await send("/api/quiet-windows/7", "DELETE", undefined, base, false)).status).toBe(401);
    expect((await send("/api/quiet-windows/7", "DELETE", undefined, "https://attacker.example")).status).toBe(403);
    expect((await send("/api/quiet-windows/7x", "DELETE")).status).toBe(400);
    expect(deleteQuietWindow).not.toHaveBeenCalled();
    expect((await send("/api/quiet-windows/8", "DELETE")).status).toBe(404);
    expect((await send("/api/quiet-windows/7", "DELETE")).status).toBe(200);
  });

  it("bounds quiet-window duration and accepts only configured hosts", async () => {
    expect((await send("/api/quiet-windows", "POST", { hostId: "unknown", durationMinutes: 60 })).status).toBe(404);
    expect((await send("/api/quiet-windows", "POST", { hostId: "agent", durationMinutes: 10081 })).status).toBe(400);
    const ok = await send("/api/quiet-windows", "POST", { hostId: "agent", durationMinutes: 60 });
    expect(ok.status).toBe(201);
    expect(await ok.json()).toMatchObject({ hostId: "agent", endsAt: "2026-11-29T01:00:00.000Z" });
    expect(createQuietWindow).toHaveBeenCalled();
  });
});
