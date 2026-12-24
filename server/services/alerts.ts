// Per-host alerts (docs/plans/multi-host-h2.md › "Per-host alerts").
//
//   evaluate(host, type, active)   active: true → open (or update the message)
//                                          false → resolve an open one
//                                          null  → unknown: change nothing
//
// State is keyed by (host, type) and lives in the `alerts` table: open rows
// are loaded into memory at start, so alerts survive a hub restart. The
// partial unique index allows at most one open alert per (host, type).
// Times are timestamptz written from JS (never a database default).
import type { AlertRow, NotificationResult } from "@shared/schema";
import { getDb } from "../db";

/** service:<unit> / service:user:<unit> (2.8): free text in the table, one open alert per (host, type). */
export type AlertType = "temperature" | "disk" | "offline" | `service:${string}`;
export type Severity = "warning" | "critical";
export type Alert = {
  id: number;
  hostId: string;
  type: AlertType;
  severity: Severity;
  message: string;
  startedAt: Date;
  resolvedAt: Date | null;
  /** What became of the "opened" message; missing = not known. */
  notification?: NotificationResult | null;
};
export type NewAlert = Omit<Alert, "id" | "resolvedAt" | "notification">;

/** Answer size of listRecent(): an agent with flapping services can make thousands of rows. */
const MAX_RECENT = 1000;

export interface AlertStore {
  listOpen(): Promise<Alert[]>;
  open(a: NewAlert): Promise<Alert>;
  update(id: number, message: string): Promise<void>;
  resolve(id: number, at: Date): Promise<void>;
  setNotification(id: number, result: NotificationResult): Promise<void>;
  /** Open alerts plus those resolved at or after `since`, oldest first, at most the newest MAX_RECENT. */
  listRecent(since: Date): Promise<Alert[]>;
  pruneResolved(before: Date): Promise<void>;
}

export const TEMPERATURE_THRESHOLD = 70; // °C, the rule PiDeck has always had
// Hysteresis (PD-19): open after this many samples in a row above the
// threshold, resolve only at or below TEMPERATURE_RESOLVE_AT. In between,
// nothing changes, so a host hovering around 70 °C doesn't flap every minute.
export const TEMPERATURE_OPEN_SAMPLES = 2;
export const TEMPERATURE_RESOLVE_AT = 67; // °C

/**
 * One temperature sample → evaluate() input, given how many hot samples in a
 * row came before it. Returns the new streak too.
 */
export function temperatureVerdict(
  temp: unknown,
  hotStreak: number,
  policy: { temperatureThreshold: number; temperatureResolveAt: number; temperatureOpenSamples: number } = {
    temperatureThreshold: TEMPERATURE_THRESHOLD, temperatureResolveAt: TEMPERATURE_RESOLVE_AT, temperatureOpenSamples: TEMPERATURE_OPEN_SAMPLES,
  },
): { active: boolean | null; hotStreak: number } {
  if (typeof temp !== "number" || !Number.isFinite(temp)) return { active: false, hotStreak: 0 }; // no sensor
  if (temp > policy.temperatureThreshold) {
    const streak = hotStreak + 1;
    return { active: streak >= policy.temperatureOpenSamples ? true : null, hotStreak: streak };
  }
  return { active: temp <= policy.temperatureResolveAt ? false : null, hotStreak: 0 };
}

export function diskVerdict(value: unknown, streak: number, policy: { diskThreshold: number; diskResolveAt: number; diskOpenSamples: number }): { active: boolean | null; streak: number } {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) return { active: null, streak: 0 };
  if (value > policy.diskThreshold) {
    const next = streak + 1;
    return { active: next >= policy.diskOpenSamples ? true : null, streak: next };
  }
  return { active: value <= policy.diskResolveAt ? false : null, streak: 0 };
}

export function diskMessage(value: number, threshold: number) {
  return `Disk usage above ${threshold}% (${value.toFixed(1)}%)`;
}

async function lazy() {
  const [{ alerts }, { and, eq, gte, isNull, isNotNull, lt, or, asc, desc }] = await Promise.all([import("@shared/schema"), import("drizzle-orm")]);
  return { db: getDb(), t: alerts, and, eq, gte, isNull, isNotNull, lt, or, asc, desc };
}
export const alertFromRow = (r: AlertRow): Alert =>
  ({ ...r, type: r.type as AlertType, severity: r.severity as Severity, notification: r.notification as NotificationResult | null });

export const pgAlertStore: AlertStore = {
  async listOpen() {
    const { db, t, isNull, asc } = await lazy();
    return (await db.select().from(t).where(isNull(t.resolvedAt)).orderBy(asc(t.startedAt))).map(alertFromRow);
  },
  async open(a) {
    const { db, t } = await lazy();
    const [row] = await db.insert(t).values({ ...a, resolvedAt: null }).returning();
    return alertFromRow(row);
  },
  async update(id, message) {
    const { db, t, eq } = await lazy();
    await db.update(t).set({ message }).where(eq(t.id, id));
  },
  async resolve(id, at) {
    const { db, t, eq } = await lazy();
    await db.update(t).set({ resolvedAt: at }).where(eq(t.id, id));
  },
  async setNotification(id, result) {
    const { db, t, eq } = await lazy();
    await db.update(t).set({ notification: result }).where(eq(t.id, id));
  },
  async listRecent(since) {
    const { db, t, or, isNull, gte, desc } = await lazy();
    return (await db.select().from(t).where(or(isNull(t.resolvedAt), gte(t.resolvedAt, since))).orderBy(desc(t.startedAt)).limit(MAX_RECENT)).map(alertFromRow).reverse();
  },
  async pruneResolved(before) {
    const { db, t, and, isNotNull, lt } = await lazy();
    await db.delete(t).where(and(isNotNull(t.resolvedAt), lt(t.resolvedAt, before)));
  },
};

/** In memory, same contract (unit tests). */
export function memoryAlertStore(seed: Alert[] = []): AlertStore & { rows: Alert[] } {
  const rows = seed.map((a) => ({ ...a }));
  let nextId = rows.reduce((m, a) => Math.max(m, a.id), 0) + 1;
  return {
    rows,
    async listOpen() { return rows.filter((a) => !a.resolvedAt).map((a) => ({ ...a })); },
    async open(a) {
      if (rows.some((r) => !r.resolvedAt && r.hostId === a.hostId && r.type === a.type)) throw new Error("duplicate open alert");
      const row = { ...a, id: nextId++, resolvedAt: null };
      rows.push(row);
      return { ...row };
    },
    async update(id, message) { const r = rows.find((x) => x.id === id); if (r) r.message = message; },
    async resolve(id, at) { const r = rows.find((x) => x.id === id); if (r) r.resolvedAt = at; },
    async setNotification(id, result) { const r = rows.find((x) => x.id === id); if (r) r.notification = result; },
    async listRecent(since) { return rows.filter((a) => !a.resolvedAt || a.resolvedAt >= since).map((a) => ({ ...a })); },
    async pruneResolved(before) {
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].resolvedAt && rows[i].resolvedAt! < before) rows.splice(i, 1);
    },
  };
}

export type Change = "opened" | "updated" | "resolved" | "none";

export type AlertTransitionHandler = (event: "opened" | "resolved", alert: Alert) => void | Promise<void>;

export function createAlertManager({
  store = pgAlertStore,
  now = () => new Date(),
  onTransition,
}: {
  store?: AlertStore;
  now?: () => Date;
  onTransition?: AlertTransitionHandler;
} = {}) {
  const open = new Map<string, Alert>();
  const key = (host: string, type: string) => `${host}\u0000${type}`;
  let loaded = false;

  return {
    get loaded() {
      return loaded;
    },

    /** Load open alerts from the store (at start: they survive a restart). */
    async load() {
      open.clear();
      for (const a of await store.listOpen()) open.set(key(a.hostId, a.type), a);
      loaded = true;
    },

    async evaluate(
      hostId: string,
      type: AlertType,
      active: boolean | null,
      info: { severity: Severity; message: string; startedAt?: Date },
    ): Promise<Change> {
      if (active === null) return "none";
      const k = key(hostId, type);
      const cur = open.get(k);
      if (active && !cur) {
        const a = await store.open({ hostId, type, severity: info.severity, message: info.message, startedAt: info.startedAt ?? now() });
        open.set(k, a);
        if (onTransition) await onTransition("opened", { ...a });
        return "opened";
      }
      if (active && cur) {
        if (cur.message === info.message) return "none";
        await store.update(cur.id, info.message);
        cur.message = info.message;
        return "updated";
      }
      if (!active && cur) {
        const resolvedAt = now();
        await store.resolve(cur.id, resolvedAt);
        open.delete(k);
        if (onTransition) await onTransition("resolved", { ...cur, resolvedAt });
        return "resolved";
      }
      return "none";
    },

    /** Open alerts (all hosts, or one). */
    openAlerts(hostId?: string): Alert[] {
      return [...open.values()].filter((a) => hostId === undefined || a.hostId === hostId).map((a) => ({ ...a }));
    },

    /** Keep what became of an alert's "opened" message: for the history, and for the end of a quiet window. */
    async setNotification(id: number, result: NotificationResult): Promise<void> {
      for (const a of open.values()) if (a.id === id) a.notification = result;
      await store.setNotification(id, result);
    },

    listRecent: (since: Date) => store.listRecent(since),
    pruneResolved: (before: Date) => store.pruneResolved(before),
  };
}

export type AlertManager = ReturnType<typeof createAlertManager>;

export function temperatureMessage(t: number) {
  return `Temperature above ${TEMPERATURE_THRESHOLD} °C (${t.toFixed(1)} °C)`;
}
export function offlineMessage(since: Date) {
  return `Not answering since ${since.toISOString()}`;
}

/** The type of a listed unit's alert. */
export const serviceAlertType = (unit: string, user: boolean): AlertType => `service:${user ? "user:" : ""}${unit}`;
/** "edge-mail-listener (user) is inactive" — the UI adds the host and "since …" (startedAt). */
export function serviceMessage(s: { unit: string; user: boolean; state: string | null }) {
  const state = s.state === "not-found" ? "not found" : s.state ?? "unknown";
  return `${s.unit}${s.user ? " (user)" : ""} is ${state}`;
}
