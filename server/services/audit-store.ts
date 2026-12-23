// The audit_events table (4.1): add, read, and forget after PIDECK_AUDIT_DAYS.
// Nothing here changes an entry, and no route deletes one.
import type { SQL } from "drizzle-orm";
import { AUDIT_OK_RESULTS } from "@shared/audit";
import type { AuditEventRow } from "@shared/schema";
import type { PagePoint } from "./keyset";

export type NewAuditRow = Omit<AuditEventRow, "id">;
export type AuditFilter = {
  /** First part of the action: "docker" finds docker.restart and docker.stop. */
  area?: string | undefined;
  result?: "ok" | "failed" | undefined;
  /** Part of the actor, target or address. */
  q?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
};
export interface AuditStore {
  add(rows: NewAuditRow[]): Promise<void>;
  prune(before: Date): Promise<void>;
  page(filter: AuditFilter, before: PagePoint | null, limit: number): Promise<AuditEventRow[]>;
  count(filter: AuditFilter): Promise<number>;
}

async function tables() {
  const [{ getDb }, { auditEvents }, orm] = await Promise.all([import("../db"), import("@shared/schema"), import("drizzle-orm")]);
  return { db: getDb(), t: auditEvents, ...orm };
}
type Tables = Awaited<ReturnType<typeof tables>>;

function where({ t, and, eq, gte, ilike, inArray, like, lt, lte, notInArray, or }: Tables, f: AuditFilter, before: PagePoint | null = null): SQL | undefined {
  const part = f.q === undefined ? "" : `%${f.q.replace(/[\\%_]/g, "\\$&")}%`;
  return and(
    f.area === undefined ? undefined : or(eq(t.action, f.area), like(t.action, `${f.area}.%`)),
    f.result === undefined ? undefined : f.result === "ok" ? inArray(t.result, [...AUDIT_OK_RESULTS]) : notInArray(t.result, [...AUDIT_OK_RESULTS]),
    part === "" ? undefined : or(ilike(t.actor, part), ilike(t.target, part), ilike(t.address, part)),
    f.from === undefined ? undefined : gte(t.at, f.from),
    f.to === undefined ? undefined : lte(t.at, f.to),
    before === null ? undefined : or(lt(t.at, before.at), and(eq(t.at, before.at), lt(t.id, before.id))),
  );
}

export const pgAuditStore: AuditStore = {
  async add(rows) {
    const { schemaReady } = await import("../db-schema");
    if (!schemaReady()) throw new Error("database migrations are pending");
    const { db, t } = await tables();
    await db.insert(t).values(rows);
  },
  async prune(before) {
    const { db, t, lt } = await tables();
    await db.delete(t).where(lt(t.at, before));
  },
  async page(filter, before, limit) {
    const x = await tables();
    return x.db.select().from(x.t).where(where(x, filter, before)).orderBy(x.desc(x.t.at), x.desc(x.t.id)).limit(limit);
  },
  async count(filter) {
    const x = await tables();
    return x.db.$count(x.t, where(x, filter));
  },
};
