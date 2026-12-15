// S8 (perf/shell): shared/api-schemas.ts builds every schema with zod/mini at
// runtime and exports them cast to the classic ZodType (asClassic). These tests
// pin the runtime behavior the cast must preserve: parse/safeParse still validate
// (every widget answer is still checked at runtime), strict objects reject extra
// keys, nulls stay gaps, and the classic z.toJSONSchema() still accepts the cast
// schemas (docs/openapi.json is generated from them; check:openapi proves the
// bytes are unchanged).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ENDPOINT_SCHEMAS,
  alertPolicySchema,
  historySchema,
  hostsResponseSchema,
  systemInfoSchema,
  unavailableSchema,
} from "@shared/api-schemas";

describe("api-schemas (zod/mini runtime, classic-typed exports)", () => {
  it("systemInfoSchema accepts a valid payload and rejects a wrong shape", () => {
    const good = {
      hostname: "hub", os: "Ubuntu", kernel: "6.8", architecture: "aarch64", uptime: "2d",
      cpu: 12, memory: { used: 1, total: 8, percentage: 12 }, temperature: null,
      network: { ip: "10.0.0.1", status: "up" },
      diskIO: { readSpeed: 1, writeSpeed: 2, utilization: 3 }, networkBandwidth: { rx: 4, tx: 5 },
    };
    expect(systemInfoSchema.safeParse(good).success).toBe(true);
    expect(systemInfoSchema.safeParse({ ...good, cpu: "12" }).success).toBe(false);
    expect(systemInfoSchema.safeParse({ ...good, memory: { used: 1, total: 8 } }).success).toBe(false);
  });

  it("historySchema keeps nulls as gaps and rejects non-numbers", () => {
    const row = {
      timestamp: "2026-06-15T12:00:00Z", cpuUsage: null, memoryUsage: 42, temperature: null,
      diskReadSpeed: 1, diskWriteSpeed: null, networkRx: 3, networkTx: null,
    };
    const parsed = historySchema.safeParse([row]);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data[0].cpuUsage).toBeNull();
    expect(historySchema.safeParse([{ ...row, cpuUsage: "high" }]).success).toBe(false);
  });

  it("unavailableSchema is strict: unknown keys are rejected", () => {
    expect(unavailableSchema.safeParse({ available: false, reason: "not-installed", message: "no", extra: 1 }).success).toBe(false);
    expect(unavailableSchema.safeParse({ available: false, reason: "no-device", message: "no" }).success).toBe(true);
    expect(unavailableSchema.safeParse({ available: false, reason: "bogus", message: "no" }).success).toBe(false);
  });

  it("hostsResponseSchema validates a fleet list and rejects a bad status enum", () => {
    const host = {
      id: "hub", label: "hub", local: true, status: "online", version: "3.3.0", lastSeen: null,
      history: "ok", logs: true, services: true, fixture: true, protocolVersion: 2,
      capabilities: { sample: true, logs: true, services: true, paths: true },
      platform: { os: "linux", kernel: "6.8", architecture: "aarch64" },
    };
    expect(hostsResponseSchema.safeParse([host]).success).toBe(true);
    expect(hostsResponseSchema.safeParse([{ ...host, status: "maybe" }]).success).toBe(false);
  });

  it("alertPolicySchema enforces numbers", () => {
    const ok = { temperatureThreshold: 80, temperatureResolveAt: 70, temperatureOpenSamples: 2, diskThreshold: 90, diskResolveAt: 85, diskOpenSamples: 2 };
    expect(alertPolicySchema.safeParse(ok).success).toBe(true);
    expect(alertPolicySchema.safeParse({ ...ok, diskThreshold: "90" }).success).toBe(false);
  });

  it("ENDPOINT_SCHEMAS values are runnable schemas (safeParse exists and works)", () => {
    for (const [url, schema] of Object.entries(ENDPOINT_SCHEMAS)) {
      expect(typeof (schema as unknown as { safeParse: unknown }).safeParse, url).toBe("function");
    }
    expect(ENDPOINT_SCHEMAS["/api/metrics/ram"].safeParse({ total: 1, used: 1, free: 0, usage: 50 }).success).toBe(true);
  });

  it("classic z.toJSONSchema accepts the asClassic-cast mini schemas", () => {
    // openapi-contract.ts requires classic ZodType; the generator calls this on them.
    const json = z.toJSONSchema(alertPolicySchema as unknown as z.ZodType);
    expect(json.type).toBe("object");
    expect(Object.keys((json as { properties: Record<string, unknown> }).properties).sort()).toEqual([
      "diskOpenSamples", "diskResolveAt", "diskThreshold", "temperatureOpenSamples", "temperatureResolveAt", "temperatureThreshold",
    ]);
  });
});
