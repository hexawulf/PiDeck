import { describe, expect, it } from "vitest";
import type { HostSummary } from "../../server/hosts";
import { changedInventoryFields, createInventorySnapshot, INVENTORY_INTERVAL_MS, INVENTORY_RETENTION_MS, memoryInventoryStore, recordInventorySnapshots } from "../../server/services/fleet-inventory";

const host = (version: string): HostSummary => ({
  id: "node-1", label: "Node 1", local: false, status: "online", version, lastSeen: "2026-11-29T00:00:00.000Z", history: "ok", logs: true, services: true,
  protocolVersion: 1, capabilities: { sample: true, logs: true, services: true, paths: true }, platform: { os: "Linux", kernel: "6.1", architecture: "arm64" },
});

describe("bounded fleet inventory", () => {
  it("records an initial baseline, suppresses unchanged ticks, and records drift", async () => {
    const store = memoryInventoryStore();
    const start = new Date("2026-11-29T00:00:00Z");
    const original = createInventorySnapshot(host("2.14.1"), [{ unit: "sshd.service", user: false, listed: true }], start);
    await recordInventorySnapshots([original], store, start);
    await recordInventorySnapshots([createInventorySnapshot(host("2.14.1"), [{ unit: "sshd.service", user: false, listed: true }], new Date(start.getTime() + 60_000))], store, new Date(start.getTime() + 60_000));
    expect(store.rows).toHaveLength(1);
    const changed = createInventorySnapshot(host("3.0.0"), [{ unit: "sshd.service", user: false, listed: true }], new Date(start.getTime() + 120_000));
    await recordInventorySnapshots([changed], store, changed.capturedAt);
    expect(store.rows).toHaveLength(2);
    expect(changedInventoryFields(original, changed)).toContain("version");
    expect(changedInventoryFields(original, changed)).not.toContain("capturedAt");
  });

  it("an agent whose data changes every tick cannot fill the table (LOGIC-006)", async () => {
    const store = memoryInventoryStore();
    const start = Date.parse("2026-11-29T00:00:00Z");
    for (let i = 0; i < 120; i++) {
      const at = new Date(start + i * 60_000);
      await recordInventorySnapshots([createInventorySnapshot(host(`v${i}`), null, at)], store, at);
    }
    expect(store.rows.length).toBeLessThanOrEqual(26); // two hours
    expect(store.rows.length).toBeGreaterThan(10);
  });

  it("takes periodic snapshots and prunes outside the 30-day window", async () => {
    const store = memoryInventoryStore();
    const start = new Date("2026-10-01T00:00:00Z");
    const first = createInventorySnapshot(host("2.14.1"), null, start);
    await recordInventorySnapshots([first], store, start);
    const next = new Date(start.getTime() + INVENTORY_INTERVAL_MS);
    await recordInventorySnapshots([createInventorySnapshot(host("2.14.1"), null, next)], store, next);
    expect(store.rows).toHaveLength(2);
    await store.prune(new Date(next.getTime() - INVENTORY_RETENTION_MS));
    expect(store.rows).toHaveLength(2);
    await store.prune(new Date(next.getTime() - 1));
    expect(store.rows).toHaveLength(1);
  });
});
