// DB-gated fleet inventory store tests under TimeZone=Asia/Taipei.
// Needs PIDECK_TEST_PG_URL (see tests/db/pg-helpers.ts); skipped otherwise.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { migrate } from "../../scripts/migrate-core.mjs";
import { connect, dbUrl, dropDb, hasPg, PROD_TZ, quiet, scratchDb } from "../db/pg-helpers";
import type { InventorySnapshot } from "../../server/services/fleet-inventory";

if (!hasPg) console.warn("[fleet-inventory.db.test] PIDECK_TEST_PG_URL not set: inventory DB tests skipped");

let name = "";
let client: pg.Client;
let mod: typeof import("../../server/services/fleet-inventory");

beforeAll(async () => {
  if (!hasPg) return;
  name = await scratchDb("pideck_inv");
  client = await connect(dbUrl(name));
  await client.query(`ALTER DATABASE "${name}" SET TimeZone = '${PROD_TZ}'`);
  await migrate(client, { log: quiet });
  process.env.DATABASE_URL = dbUrl(name);
  mod = await import("../../server/services/fleet-inventory");
});

afterAll(async () => {
  if (!hasPg) return;
  await client?.end().catch(() => {});
  if (name) await dropDb(name);
});

const t0 = Date.parse("2026-12-01T00:00:00.000Z");
function snap(hostId: string, minutes: number, version: string): InventorySnapshot {
  return {
    hostId,
    capturedAt: new Date(t0 + minutes * 60_000),
    fingerprint: `${hostId}-${minutes}`,
    os: "Linux",
    kernel: "6.12",
    architecture: "arm64",
    version,
    protocolVersion: 1,
    capabilities: { sample: true, logs: true, services: true, paths: true },
    services: [{ unit: "sshd.service", user: false, listed: true }],
    dockerCount: null,
    pm2Count: null,
  };
}

describe.skipIf(!hasPg)("pgInventoryStore.latestByHost under TimeZone=Asia/Taipei", () => {
  it("returns only the two newest snapshots per host, newest first, like the memory store", async () => {
    const { pgInventoryStore, memoryInventoryStore } = mod;
    const seed = [
      // busy: 5 snapshots inserted out of order; quiet: 1; pair: exactly 2.
      snap("busy", 30, "3.0.0"), snap("busy", 10, "2.14.0"), snap("busy", 50, "3.2.1"),
      snap("busy", 20, "2.14.1"), snap("busy", 40, "3.1.0"),
      snap("quiet", 5, "3.2.1"),
      snap("pair", 7, "3.1.0"), snap("pair", 8, "3.2.1"),
    ];
    await pgInventoryStore.insert(seed);

    const latest = await pgInventoryStore.latestByHost();
    expect([...latest.keys()].sort()).toEqual(["busy", "pair", "quiet"]);
    expect(latest.get("busy")!.map((s) => s.version)).toEqual(["3.2.1", "3.1.0"]);
    expect(latest.get("quiet")!.map((s) => s.version)).toEqual(["3.2.1"]);
    expect(latest.get("pair")!.map((s) => s.version)).toEqual(["3.2.1", "3.1.0"]);

    // Same decoded shape as before: Date timestamps, parsed JSON, row ids.
    const newest = latest.get("busy")![0];
    expect(newest.capturedAt).toBeInstanceOf(Date);
    expect(newest.capturedAt.toISOString()).toBe("2026-12-01T00:50:00.000Z");
    expect(newest.capabilities).toEqual({ sample: true, logs: true, services: true, paths: true });
    expect(newest.services).toEqual([{ unit: "sshd.service", user: false, listed: true }]);
    expect(typeof newest.id).toBe("number");

    // The in-memory store (used in tests and NODE_ENV=test) gives the same answer.
    const mem = await memoryInventoryStore(seed).latestByHost();
    const versions = (m: Map<string, InventorySnapshot[]>) =>
      Object.fromEntries([...m].map(([host, rows]) => [host, rows.map((r) => r.fingerprint)]));
    expect(versions(latest)).toEqual(versions(mem));
  });

  it("returns an empty map when no snapshots are stored", async () => {
    const { pgInventoryStore } = mod;
    await client.query("DELETE FROM fleet_inventory_snapshots");
    expect((await pgInventoryStore.latestByHost()).size).toBe(0);
  });
});
