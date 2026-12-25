// DB-gated: the audit log in real Postgres. Skipped without PIDECK_TEST_PG_URL.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { migrate } from "../../scripts/migrate-core.mjs";
import { connect, dbUrl, dropDb, hasPg, quiet, scratchDb } from "../db/pg-helpers";

vi.mock("../../server/db-schema", () => ({ schemaReady: () => true }));
let name = "";
let client: pg.Client;
beforeAll(async () => {
  if (!hasPg) return;
  name = await scratchDb("pideck_audit");
  client = await connect(dbUrl(name));
  await migrate(client, { log: quiet });
  process.env.DATABASE_URL = dbUrl(name);
});
afterAll(async () => {
  if (!hasPg) return;
  await client?.end().catch(() => {});
  if (name) await dropDb(name);
});

describe.skipIf(!hasPg)("audit log in Postgres", () => {
  it("stores, filters, and forgets after the days that are set", async () => {
    const { createAudit } = await import("../../server/services/audit");
    const { pgAuditStore: store } = await import("../../server/services/audit-store");
    let now = Date.parse("2026-01-01T00:00:00Z");
    const audit = createAudit({ store, now: () => now, keepDays: () => 30, logger: { log() {}, warn(m: string) { throw new Error(m); } } });
    const me = { user: 1, email: "me@example.org", ip: "198.51.100.7" };
    const put = async (area: string, action: string, target: string, result: string, who: typeof me | { ip: string } = me) => {
      audit({ area, action, target, result }, who);
      await audit.settled();
      now += 60_000;
    };
    await put("docker", "restart", "nginx", "ok");
    await put("docker", "stop", "100%_done", "error");
    await put("dockerx", "stop", "100 done", "ok");
    await put("cron", "run", "/opt/a.sh", "exit:0");
    await put("auth", "sign-in", "password", "invalid_password", { ip: "203.0.113.9" });
    const find = async (f: Parameters<typeof store.page>[0]) => {
      const list = await store.page(f, null, 50);
      expect(await store.count(f)).toBe(list.length);
      return list.map((r) => r.target);
    };
    expect(await find({})).toEqual(["password", "/opt/a.sh", "100 done", "100%_done", "nginx"]);
    expect(await find({ area: "docker" })).toEqual(["100%_done", "nginx"]);
    expect(await find({ result: "failed" })).toEqual(["password", "100%_done"]);
    expect(await find({ result: "ok" })).toEqual(["/opt/a.sh", "100 done", "nginx"]);
    expect(await find({ q: "%_" })).toEqual(["100%_done"]); // no wildcards
    expect(await find({ q: "ME@EX" })).toHaveLength(4);
    expect(await find({ q: "203.0.113" })).toEqual(["password"]);
    expect(await find({ from: new Date("2026-01-01T00:01:00Z"), to: new Date("2026-01-01T00:02:00Z") })).toEqual(["100 done", "100%_done"]);

    now = Date.parse("2026-01-31T00:01:30Z");
    await put("pm2", "stop", "web", "ok");
    expect(await find({})).toEqual(["web", "password", "/opt/a.sh", "100 done"]);
  });
  it("a page of 100,000 entries takes less than 100 ms", async () => {
    const { pgAuditStore: store } = await import("../../server/services/audit-store");
    await client.query("INSERT INTO audit_events (at, actor, action, target, result, address) SELECT timestamptz '2026-02-01Z' + i * interval '1 minute', 'user 1', 'docker.stop', 'c' || i, 'ok', '198.51.100.7' FROM generate_series(1, 100000) i");
    await client.query("ANALYZE audit_events");
    const start = performance.now();
    await Promise.all([store.page({}, null, 51), store.count({})]);
    expect(performance.now() - start).toBeLessThan(100);
    // Deep in an export: the index leads to the place, the newer rows aren't read again.
    const { olderThan } = await import("../../server/services/keyset");
    const { auditEvents: t } = await import("@shared/schema");
    const { getDb } = await import("../../server/db");
    const { desc, sql } = await import("drizzle-orm");
    const point = { at: new Date("2026-02-05T00:00:00Z"), id: 5760 };
    const plan = JSON.stringify((await getDb().execute(sql`EXPLAIN (ANALYZE, FORMAT JSON) ${getDb().select().from(t).where(olderThan(t.at, t.id, point)).orderBy(desc(t.at), desc(t.id)).limit(1000)}`)).rows);
    expect(plan).toContain('"Index Cond"');
    expect(plan).not.toContain("Rows Removed by Filter");
    expect((await store.page({}, point, 2)).map((r) => r.target)).toEqual(["c5759", "c5758"]);
  });
});
