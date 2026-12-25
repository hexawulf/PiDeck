// Hourly metric rollups in historical_rollups (7d / 30d / 90d charts).
//
// TIMEZONE SAFETY:
// `historical_metrics."timestamp"` is `timestamp without time zone` holding UTC
// wall time, while prod's database TimeZone is Asia/Taipei. Converting via
// `("timestamp" AT TIME ZONE 'UTC')` yields the exact UTC timestamptz instant,
// and `date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC')` always
// buckets on UTC hour boundaries regardless of the session's TimeZone setting.
import { getDb } from "../db";
import type { HistoryRow } from "./history";

export type RollupHistoryRow = HistoryRow & {
  samples?: number;
  cpuMax?: number | null;
  memoryMax?: number | null;
  temperatureMax?: number | null;
  diskReadMax?: number | null;
  diskWriteMax?: number | null;
  networkRxMax?: number | null;
  networkTxMax?: number | null;
};

export interface RollupStore {
  /** Idempotent upsert of all raw rows at or after `sinceIso` (UTC ISO) into hourly buckets. */
  rollupSince(sinceIso: string): Promise<void>;
  /** Idempotent backfill of all currently retained raw rows in historical_metrics. */
  backfill(): Promise<void>;
  /** Prune rollup rows older than `before` (UTC Date). */
  prune(before: Date): Promise<void>;
  /** Read hourly rollup rows for one host since `since` (UTC Date), oldest first. */
  range(hostId: string, since: Date): Promise<RollupHistoryRow[]>;
  /** The newest hour (its start) each host has a row for. */
  latestHours(): Promise<Map<string, Date>>;
}

async function lazy() {
  const [{ historicalRollups }, { sql, and, eq, gte, lt, asc, max }] = await Promise.all([
    import("@shared/schema"),
    import("drizzle-orm"),
  ]);
  return { db: getDb(), t: historicalRollups, sql, and, eq, gte, lt, asc, max };
}

export const rollupStore: RollupStore = {
  async rollupSince(sinceIso: string): Promise<void> {
    const { db, sql } = await lazy();
    // Truncate sinceIso down to its UTC hour start so the boundary hour is
    // aggregated completely (never partially overwritten with half an hour).
    const sinceMs = Date.parse(sinceIso);
    const hourFloorIso = Number.isFinite(sinceMs)
      ? new Date(Math.floor(sinceMs / 3_600_000) * 3_600_000).toISOString()
      : sinceIso;

    await db.execute(sql`
      INSERT INTO historical_rollups (
        host_id, hour, samples,
        cpu_avg, cpu_max,
        memory_avg, memory_max,
        temperature_avg, temperature_max,
        disk_read_avg, disk_read_max,
        disk_write_avg, disk_write_max,
        network_rx_avg, network_rx_max,
        network_tx_avg, network_tx_max
      )
      SELECT
        host_id,
        date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC') AS hour,
        COUNT(*)::int AS samples,
        ROUND(AVG(cpu_usage))::int AS cpu_avg,
        MAX(cpu_usage)::int AS cpu_max,
        ROUND(AVG(memory_usage))::int AS memory_avg,
        MAX(memory_usage)::int AS memory_max,
        ROUND(AVG(temperature))::int AS temperature_avg,
        MAX(temperature)::int AS temperature_max,
        ROUND(AVG(disk_read_speed))::int AS disk_read_avg,
        MAX(disk_read_speed)::int AS disk_read_max,
        ROUND(AVG(disk_write_speed))::int AS disk_write_avg,
        MAX(disk_write_speed)::int AS disk_write_max,
        ROUND(AVG(network_rx))::int AS network_rx_avg,
        MAX(network_rx)::int AS network_rx_max,
        ROUND(AVG(network_tx))::int AS network_tx_avg,
        MAX(network_tx)::int AS network_tx_max
      FROM historical_metrics
      WHERE "timestamp" >= ${hourFloorIso}::timestamp
      GROUP BY host_id, date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC')
      ON CONFLICT (host_id, hour) DO UPDATE SET
        samples = EXCLUDED.samples,
        cpu_avg = EXCLUDED.cpu_avg,
        cpu_max = EXCLUDED.cpu_max,
        memory_avg = EXCLUDED.memory_avg,
        memory_max = EXCLUDED.memory_max,
        temperature_avg = EXCLUDED.temperature_avg,
        temperature_max = EXCLUDED.temperature_max,
        disk_read_avg = EXCLUDED.disk_read_avg,
        disk_read_max = EXCLUDED.disk_read_max,
        disk_write_avg = EXCLUDED.disk_write_avg,
        disk_write_max = EXCLUDED.disk_write_max,
        network_rx_avg = EXCLUDED.network_rx_avg,
        network_rx_max = EXCLUDED.network_rx_max,
        network_tx_avg = EXCLUDED.network_tx_avg,
        network_tx_max = EXCLUDED.network_tx_max
    `);
  },

  async backfill(): Promise<void> {
    const { db, sql } = await lazy();
    await db.execute(sql`
      INSERT INTO historical_rollups (
        host_id, hour, samples,
        cpu_avg, cpu_max,
        memory_avg, memory_max,
        temperature_avg, temperature_max,
        disk_read_avg, disk_read_max,
        disk_write_avg, disk_write_max,
        network_rx_avg, network_rx_max,
        network_tx_avg, network_tx_max
      )
      SELECT
        host_id,
        date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC') AS hour,
        COUNT(*)::int AS samples,
        ROUND(AVG(cpu_usage))::int AS cpu_avg,
        MAX(cpu_usage)::int AS cpu_max,
        ROUND(AVG(memory_usage))::int AS memory_avg,
        MAX(memory_usage)::int AS memory_max,
        ROUND(AVG(temperature))::int AS temperature_avg,
        MAX(temperature)::int AS temperature_max,
        ROUND(AVG(disk_read_speed))::int AS disk_read_avg,
        MAX(disk_read_speed)::int AS disk_read_max,
        ROUND(AVG(disk_write_speed))::int AS disk_write_avg,
        MAX(disk_write_speed)::int AS disk_write_max,
        ROUND(AVG(network_rx))::int AS network_rx_avg,
        MAX(network_rx)::int AS network_rx_max,
        ROUND(AVG(network_tx))::int AS network_tx_avg,
        MAX(network_tx)::int AS network_tx_max
      FROM historical_metrics
      GROUP BY host_id, date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC')
      ON CONFLICT (host_id, hour) DO UPDATE SET
        samples = EXCLUDED.samples,
        cpu_avg = EXCLUDED.cpu_avg,
        cpu_max = EXCLUDED.cpu_max,
        memory_avg = EXCLUDED.memory_avg,
        memory_max = EXCLUDED.memory_max,
        temperature_avg = EXCLUDED.temperature_avg,
        temperature_max = EXCLUDED.temperature_max,
        disk_read_avg = EXCLUDED.disk_read_avg,
        disk_read_max = EXCLUDED.disk_read_max,
        disk_write_avg = EXCLUDED.disk_write_avg,
        disk_write_max = EXCLUDED.disk_write_max,
        network_rx_avg = EXCLUDED.network_rx_avg,
        network_rx_max = EXCLUDED.network_rx_max,
        network_tx_avg = EXCLUDED.network_tx_avg,
        network_tx_max = EXCLUDED.network_tx_max
    `);
  },

  async prune(before: Date): Promise<void> {
    const { db, t, lt } = await lazy();
    await db.delete(t).where(lt(t.hour, before));
  },

  async range(hostId: string, since: Date): Promise<RollupHistoryRow[]> {
    const { db, t, and, eq, gte, asc } = await lazy();
    const rows = await db
      .select()
      .from(t)
      .where(and(eq(t.hostId, hostId), gte(t.hour, since)))
      .orderBy(asc(t.hour));
    return rows.map((r) => ({
      id: r.id,
      timestamp: r.hour.toISOString(),
      cpuUsage: r.cpuAvg,
      memoryUsage: r.memoryAvg,
      temperature: r.temperatureAvg,
      diskReadSpeed: r.diskReadAvg,
      diskWriteSpeed: r.diskWriteAvg,
      networkRx: r.networkRxAvg,
      networkTx: r.networkTxAvg,
      samples: r.samples,
      cpuMax: r.cpuMax,
      memoryMax: r.memoryMax,
      temperatureMax: r.temperatureMax,
      diskReadMax: r.diskReadMax,
      diskWriteMax: r.diskWriteMax,
      networkRxMax: r.networkRxMax,
      networkTxMax: r.networkTxMax,
    }));
  },

  async latestHours(): Promise<Map<string, Date>> {
    const { db, t, max } = await lazy();
    const rows = await db.select({ hostId: t.hostId, hour: max(t.hour) }).from(t).groupBy(t.hostId);
    return new Map(rows.flatMap((r) => (r.hour ? [[r.hostId, r.hour] as const] : [])));
  },
};

export function noopRollupStore(): RollupStore {
  return {
    async rollupSince() {},
    async backfill() {},
    async prune() {},
    async range() { return []; },
    async latestHours() { return new Map(); },
  };
}
