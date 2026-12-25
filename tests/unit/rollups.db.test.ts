// Hourly metric rollups under TimeZone=Asia/Taipei: UTC bucketing, avg+max,
// gaps preserved, idempotency, backfill, pruning, and EXPLAIN (ANALYZE) on 7 hosts x 90 days.
// Needs PIDECK_TEST_PG_URL; skipped otherwise.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { migrate } from "../../scripts/migrate-core.mjs";
import { connect, dbUrl, dropDb, hasPg, PROD_TZ, quiet, scratchDb } from "../db/pg-helpers";

if (!hasPg) console.warn("[rollups.db.test] PIDECK_TEST_PG_URL not set: rollup DB tests skipped");

const MIN = 60_000;
const HOUR = 3_600_000;
const H0 = Date.parse("2026-10-01T04:00:00.000Z"); // 12:00 Asia/Taipei

let name = "";
let client: pg.Client;
let historyMod: typeof import("../../server/services/history");
let rollupMod: typeof import("../../server/services/rollups");

beforeAll(async () => {
  if (!hasPg) return;
  name = await scratchDb("pideck_rollups");
  client = await connect(dbUrl(name));
  await client.query(`ALTER DATABASE "${name}" SET TimeZone = '${PROD_TZ}'`);
  await migrate(client, { log: quiet });
  process.env.DATABASE_URL = dbUrl(name);
  historyMod = await import("../../server/services/history");
  rollupMod = await import("../../server/services/rollups");
});

afterAll(async () => {
  if (!hasPg) return;
  await client?.end().catch(() => {});
  if (name) await dropDb(name);
});

describe.skipIf(!hasPg)("historical_rollups under TimeZone=Asia/Taipei", () => {
  it("buckets UTC wall-time rows into exact UTC hour timestamptz with avg+max, preserves gaps, is idempotent, and prunes", async () => {
    const { historyStore } = historyMod;
    const { rollupStore } = rollupMod;

    // Hour 0: 3 samples; Hour 1: gap (offline); Hour 2: 2 samples
    await historyStore.insert([
      { hostId: "pi-media", timestamp: new Date(H0 + 5 * MIN).toISOString(), cpuUsage: 20, memoryUsage: 40, temperature: 50, diskReadSpeed: 10, diskWriteSpeed: 20, networkRx: 100, networkTx: 50 },
      { hostId: "pi-media", timestamp: new Date(H0 + 25 * MIN).toISOString(), cpuUsage: 40, memoryUsage: 50, temperature: 72, diskReadSpeed: 30, diskWriteSpeed: 40, networkRx: 200, networkTx: 150 },
      { hostId: "pi-media", timestamp: new Date(H0 + 55 * MIN).toISOString(), cpuUsage: 60, memoryUsage: 60, temperature: 58, diskReadSpeed: 20, diskWriteSpeed: 30, networkRx: 300, networkTx: 100 },
      { hostId: "pi-media", timestamp: new Date(H0 + 2 * HOUR + 10 * MIN).toISOString(), cpuUsage: 10, memoryUsage: 30, temperature: 45, diskReadSpeed: 5, diskWriteSpeed: 5, networkRx: 50, networkTx: 25 },
      { hostId: "pi-media", timestamp: new Date(H0 + 2 * HOUR + 40 * MIN).toISOString(), cpuUsage: 30, memoryUsage: 34, temperature: 49, diskReadSpeed: 15, diskWriteSpeed: 15, networkRx: 90, networkTx: 75 },
    ]);

    await rollupStore.backfill();
    // Run backfill and rollupSince again to prove idempotency (no duplicate rows).
    await rollupStore.backfill();
    await rollupStore.rollupSince(new Date(H0).toISOString());

    const rows = await rollupStore.range("pi-media", new Date(H0 - HOUR));
    expect(rows).toHaveLength(2); // Hour 1 gap has no row!
    expect(await rollupStore.latestHours()).toEqual(new Map([["pi-media", new Date(H0 + 2 * HOUR)]]));
    expect(rows[0]).toMatchObject({
      timestamp: new Date(H0).toISOString(),
      samples: 3,
      cpuUsage: 40,
      cpuMax: 60,
      memoryUsage: 50,
      memoryMax: 60,
      temperature: 60,
      temperatureMax: 72,
      diskReadSpeed: 20,
      diskReadMax: 30,
      diskWriteSpeed: 30,
      diskWriteMax: 40,
      networkRx: 200,
      networkRxMax: 300,
      networkTx: 100,
      networkTxMax: 150,
    });
    expect(rows[1]).toMatchObject({
      timestamp: new Date(H0 + 2 * HOUR).toISOString(),
      samples: 2,
      cpuUsage: 20,
      cpuMax: 30,
    });

    // Verify prune removes H0 while keeping H0 + 2h
    await rollupStore.prune(new Date(H0 + HOUR));
    const afterPrune = await rollupStore.range("pi-media", new Date(H0 - HOUR));
    expect(afterPrune).toHaveLength(1);
    expect(afterPrune[0].timestamp).toBe(new Date(H0 + 2 * HOUR).toISOString());
  });

  it("uses historical_rollups_host_hour_uniq index on 7 hosts x 90 days (~15,120 rows)", async () => {
    // Seed 7 hosts x 90 days = 15,120 hourly rollup rows via generate_series
    await client.query(`
      INSERT INTO historical_rollups (
        host_id, hour, samples, cpu_avg, cpu_max, memory_avg, memory_max,
        temperature_avg, temperature_max, disk_read_avg, disk_read_max,
        disk_write_avg, disk_write_max, network_rx_avg, network_rx_max,
        network_tx_avg, network_tx_max
      )
      SELECT
        h.host_id,
        '2026-09-01T00:00:00Z'::timestamptz + (g.hr * interval '1 hour'),
        60,
        25 + (g.hr % 40), 65,
        50 + (g.hr % 20), 75,
        48 + (g.hr % 15), 68,
        120, 450, 80, 310, 400, 1200, 200, 900
      FROM (VALUES ('local'),('pi-media'),('vps-edge'),('nas'),('pi-dns'),('pi-home'),('vps-backup')) AS h(host_id)
      CROSS JOIN generate_series(0, 90 * 24 - 1) AS g(hr)
      ON CONFLICT (host_id, hour) DO NOTHING
    `);
    await client.query("ANALYZE historical_rollups");

    const planRes = await client.query(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT id, hour, samples, cpu_avg, cpu_max, memory_avg, temperature_avg
       FROM historical_rollups
       WHERE host_id = 'pi-media' AND hour >= '2026-09-01T00:00:00Z'::timestamptz
       ORDER BY hour ASC`,
    );
    const planText = planRes.rows.map((r: { "QUERY PLAN": string }) => r["QUERY PLAN"]).join("\n");
    expect(planText).toContain("historical_rollups_host_hour_uniq");
    expect(planText).not.toContain("Seq Scan on historical_rollups");
  });
});
