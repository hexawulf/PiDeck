// The alerts of the last PIDECK_ALERT_DAYS, newest first (4.1).
import type { SQL } from "drizzle-orm";
import { alertFromRow, type Alert } from "./alerts";
import type { PagePoint } from "./keyset";

export type AlertFilter = {
  host?: string | undefined;
  /** "service" stands for all service:<unit> alerts. */
  type?: "temperature" | "disk" | "offline" | "service" | undefined;
  severity?: "warning" | "critical" | undefined;
  /** Alerts that were open at some time between these two. */
  from?: Date | undefined;
  to?: Date | undefined;
};
export interface AlertHistory {
  page(filter: AlertFilter, before: PagePoint | null, limit: number): Promise<Alert[]>;
  count(filter: AlertFilter): Promise<number>;
  /** Hosts that have alerts here, also those no longer configured. */
  hosts(): Promise<string[]>;
}

async function tables() {
  const [{ getDb }, { alerts }, orm] = await Promise.all([import("../db"), import("@shared/schema"), import("drizzle-orm")]);
  const where = (f: AlertFilter, before: PagePoint | null = null): SQL | undefined => {
    const { and, eq, gte, isNull, like, lt, lte, or } = orm;
    return and(
      f.host === undefined ? undefined : eq(alerts.hostId, f.host),
      f.type === undefined ? undefined : f.type === "service" ? like(alerts.type, "service:%") : eq(alerts.type, f.type),
      f.severity === undefined ? undefined : eq(alerts.severity, f.severity),
      f.from === undefined ? undefined : or(isNull(alerts.resolvedAt), gte(alerts.resolvedAt, f.from)),
      f.to === undefined ? undefined : lte(alerts.startedAt, f.to),
      before === null ? undefined : or(lt(alerts.startedAt, before.at), and(eq(alerts.startedAt, before.at), lt(alerts.id, before.id))),
    );
  };
  return { db: getDb(), t: alerts, where, ...orm };
}

export const pgAlertHistory: AlertHistory = {
  async page(filter, before, limit) {
    const { db, t, where, desc } = await tables();
    return (await db.select().from(t).where(where(filter, before)).orderBy(desc(t.startedAt), desc(t.id)).limit(limit)).map(alertFromRow);
  },
  async count(filter) {
    const { db, t, where } = await tables();
    return db.$count(t, where(filter));
  },
  async hosts() {
    const { db, t, asc } = await tables();
    return (await db.selectDistinct({ id: t.hostId }).from(t).orderBy(asc(t.hostId))).map((r) => r.id);
  },
};
