import { createHash } from "node:crypto";
import type { InventoryCapabilities, InventoryService } from "@shared/schema";
import type { HostSummary } from "../hosts";

export const INVENTORY_INTERVAL_MS = 6 * 60 * 60_000;
/** A host whose data keeps changing gets one snapshot per 10 minutes, not one per tick. */
const INVENTORY_MIN_INTERVAL_MS = 10 * 60_000;
export const INVENTORY_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const MAX_INVENTORY_SERVICES = 100;

export type InventorySnapshot = {
  id?: number;
  hostId: string;
  capturedAt: Date;
  fingerprint: string;
  os: string | null;
  kernel: string | null;
  architecture: string | null;
  version: string | null;
  protocolVersion: number | null;
  capabilities: InventoryCapabilities;
  services: InventoryService[] | null;
  dockerCount: number | null;
  pm2Count: number | null;
};

export type InventoryStore = {
  latestByHost(): Promise<Map<string, InventorySnapshot[]>>;
  insert(rows: InventorySnapshot[]): Promise<void>;
  prune(before: Date): Promise<void>;
};

export function createInventorySnapshot(host: HostSummary, services: InventoryService[] | null, capturedAt: Date): InventorySnapshot {
  const content = {
    hostId: host.id,
    os: host.platform.os,
    kernel: host.platform.kernel,
    architecture: host.platform.architecture,
    version: host.version,
    protocolVersion: host.protocolVersion,
    capabilities: host.capabilities,
    services: services?.slice(0, MAX_INVENTORY_SERVICES).map((s) => ({ unit: s.unit.slice(0, 128), user: s.user, listed: s.listed })).sort((a, b) => a.unit.localeCompare(b.unit) || Number(a.user) - Number(b.user)) ?? null,
    // The existing sampled counters do not include these optional probes.
    // Keep them explicitly unknown instead of introducing per-host polling.
    dockerCount: null as number | null,
    pm2Count: null as number | null,
  };
  return { ...content, capturedAt: new Date(capturedAt), fingerprint: createHash("sha256").update(JSON.stringify(content)).digest("hex") };
}

export function changedInventoryFields(previous: InventorySnapshot | null, current: InventorySnapshot): string[] {
  if (!previous) return [];
  const fields: (keyof InventorySnapshot)[] = ["os", "kernel", "architecture", "version", "protocolVersion", "capabilities", "services", "dockerCount", "pm2Count"];
  return fields.filter((field) => JSON.stringify(previous[field]) !== JSON.stringify(current[field]));
}

export async function recordInventorySnapshots(rows: InventorySnapshot[], store: InventoryStore, now: Date): Promise<void> {
  const latest = await store.latestByHost();
  const changed = rows.filter((row) => {
    const previous = latest.get(row.hostId)?.[0];
    if (!previous) return true;
    const age = now.getTime() - previous.capturedAt.getTime();
    // Two in a row are always kept, so a single change shows at once.
    const earlier = latest.get(row.hostId)?.[1];
    const churning = earlier !== undefined && now.getTime() - earlier.capturedAt.getTime() < INVENTORY_MIN_INTERVAL_MS;
    return age >= INVENTORY_INTERVAL_MS || (previous.fingerprint !== row.fingerprint && !churning);
  });
  if (changed.length) await store.insert(changed);
}

async function table() {
  const [{ getDb }, schema, orm] = await Promise.all([import("../db"), import("@shared/schema"), import("drizzle-orm")]);
  return { db: getDb(), snapshots: schema.fleetInventorySnapshots, ...orm };
}

/** Snapshots kept per host by latestByHost(): the newest and the one before it. */
const LATEST_PER_HOST = 2;

export const pgInventoryStore: InventoryStore = {
  async latestByHost() {
    const { db, snapshots, eq, sql } = await table();
    // Per host, read only the newest snapshots through
    // fleet_inventory_host_captured_idx (host_id, captured_at DESC NULLS
    // LAST) instead of every retained row with its JSON columns. NULLS LAST
    // must match the index, or Postgres sorts all of the host's rows first.
    const hosts = db.selectDistinct({ hostId: snapshots.hostId }).from(snapshots).as("hosts");
    const latest = db
      .select()
      .from(snapshots)
      .where(eq(snapshots.hostId, hosts.hostId))
      .orderBy(sql`${snapshots.capturedAt} desc nulls last`)
      .limit(LATEST_PER_HOST)
      .as("latest");
    const rows = await db
      .select()
      .from(hosts)
      .crossJoinLateral(latest)
      .orderBy(latest.hostId, sql`${latest.capturedAt} desc nulls last`);
    const result = new Map<string, InventorySnapshot[]>();
    for (const { latest: snapshot } of rows) {
      const group = result.get(snapshot.hostId) ?? [];
      group.push(snapshot as InventorySnapshot);
      result.set(snapshot.hostId, group);
    }
    return result;
  },
  async insert(rows) {
    if (!rows.length) return;
    const { db, snapshots } = await table();
    await db.insert(snapshots).values(rows);
  },
  async prune(before) {
    const { db, snapshots, lt } = await table();
    await db.delete(snapshots).where(lt(snapshots.capturedAt, before));
  },
};

export function memoryInventoryStore(seed: InventorySnapshot[] = []): InventoryStore & { rows: InventorySnapshot[] } {
  const rows = seed.map((row) => ({ ...row }));
  let id = Math.max(0, ...rows.map((row) => row.id ?? 0));
  return {
    rows,
    async latestByHost() {
      const map = new Map<string, InventorySnapshot[]>();
      for (const row of [...rows].sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())) {
        const list = map.get(row.hostId) ?? [];
        if (list.length < LATEST_PER_HOST) list.push(row);
        map.set(row.hostId, list);
      }
      return map;
    },
    async insert(items) { for (const row of items) rows.push({ ...row, id: ++id }); },
    async prune(before) { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].capturedAt < before) rows.splice(i, 1); },
  };
}
