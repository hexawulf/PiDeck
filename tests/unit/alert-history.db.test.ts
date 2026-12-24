// DB-gated: the alert history (4.1) against real Postgres. Skipped without PIDECK_TEST_PG_URL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { migrate } from "../../scripts/migrate-core.mjs";
import { exportRows } from "../../server/services/keyset";
import { connect, dbUrl, dropDb, hasPg, PROD_TZ, quiet, scratchDb } from "../db/pg-helpers";

let name = "";
let client: pg.Client;
beforeAll(async () => {
  if (!hasPg) return;
  name = await scratchDb("pideck_alert_history");
  client = await connect(dbUrl(name));
  await client.query(`ALTER DATABASE "${name}" SET TimeZone = '${PROD_TZ}'`);
  await migrate(client, { log: quiet });
  process.env.DATABASE_URL = dbUrl(name);
  // 10,000 alerts, three with the same start; every 100th is still open.
  await client.query(`INSERT INTO alerts (host_id, type, severity, message, started_at, resolved_at, notification)
    SELECT (ARRAY['local','nas','vps'])[1 + i % 3], CASE WHEN i % 4 = 0 THEN 'service:unit' || i ELSE (ARRAY['disk','temperature','offline'])[1 + i % 3] END,
      CASE WHEN i % 5 = 0 THEN 'critical' ELSE 'warning' END, 'n' || i, timestamptz '2026-01-01Z' + (i / 3) * interval '1 hour',
      CASE WHEN i % 100 = 0 THEN NULL ELSE timestamptz '2026-01-01Z' + (i / 3) * interval '1 hour' + interval '10 minutes' END, 'sent'
    FROM generate_series(1, 10000) i`);
  await client.query("ANALYZE alerts");
});
afterAll(async () => {
  if (!hasPg) return;
  await client?.end().catch(() => {});
  if (name) await dropDb(name);
});

describe.skipIf(!hasPg)("alert history in Postgres", () => {
  it("a page of 10,000 alerts takes less than 100 ms, the last one too", async () => {
    const { pgAlertHistory: h } = await import("../../server/services/alert-history");
    await h.page({}, null, 1); // connection
    const times: Record<string, number> = {};
    const timed = async <T>(what: string, fn: () => Promise<T>) => {
      let out: T | undefined;
      for (let i = 0; i < 3; i++) { // the best of three: the queries, not a busy computer or a new connection
        const start = performance.now();
        out = await fn();
        times[what] = Math.min(times[what] ?? Infinity, performance.now() - start);
      }
      return out!;
    };
    const first = await timed("first page with count and hosts", () => Promise.all([h.page({}, null, 51), h.count({}), h.hosts()]));
    expect(first[0]).toHaveLength(51);
    expect(first.slice(1)).toEqual([10_000, ["local", "nas", "vps"]]);
    await timed("last page", () => h.page({}, { at: new Date("2026-01-02T00:00:00Z"), id: 60 }, 51));
    await timed("filtered", () => h.page({ host: "nas", type: "service", severity: "critical", from: new Date("2026-02-01T00:00:00Z"), to: new Date("2026-02-20T00:00:00Z") }, null, 51));
    for (const [what, ms] of Object.entries(times)) expect(ms, what).toBeLessThan(100);
    const { rows } = await client.query("EXPLAIN SELECT * FROM alerts ORDER BY started_at DESC, id DESC LIMIT 51");
    expect(JSON.stringify(rows)).toContain("alerts_started_at_idx");
  });

  it("pages hold every alert once, newest first, also those with the same start", async () => {
    const { pgAlertHistory: h } = await import("../../server/services/alert-history");
    const seen: string[] = [];
    for await (const text of exportRows((b, n) => h.page({}, b, Math.min(n, 700)), (a) => a.startedAt, (a) => `${a.startedAt.toISOString()} ${String(a.id).padStart(6, "0")}\n`, 100_000)) seen.push(...text.trim().split("\n"));
    expect(seen).toHaveLength(10_000);
    expect(new Set(seen).size).toBe(10_000);
    expect(seen).toEqual([...seen].sort().reverse());
  });

  it("filters", async () => {
    const { pgAlertHistory: h } = await import("../../server/services/alert-history");
    const all = await h.page({}, null, 10_000);
    const same = async (filter: Parameters<typeof h.page>[0], keep: (a: (typeof all)[number]) => boolean) => {
      const want = all.filter(keep).map((a) => a.id);
      expect(want.length).toBeGreaterThan(0);
      expect((await h.page(filter, null, 10_000)).map((a) => a.id)).toEqual(want);
      expect(await h.count(filter)).toBe(want.length);
    };
    await same({ host: "vps" }, (a) => a.hostId === "vps");
    await same({ type: "service" }, (a) => a.type.startsWith("service:"));
    await same({ type: "disk", severity: "critical" }, (a) => a.type === "disk" && a.severity === "critical");
    // open at some time in the range: started before its end, and not over before its start
    const [from, to] = [new Date("2026-02-01T00:05:00Z"), new Date("2026-02-03T00:00:00Z")];
    await same({ from, to }, (a) => a.startedAt <= to && (a.resolvedAt === null || a.resolvedAt >= from));
  });

  it("the result of the message is stored, and the retention only takes resolved alerts", async () => {
    const { pgAlertStore } = await import("../../server/services/alerts");
    const a = await pgAlertStore.open({ hostId: "new", type: "disk", severity: "warning", message: "m", startedAt: new Date("2026-01-01T00:00:00Z") });
    expect(a.notification).toBeNull();
    await pgAlertStore.setNotification(a.id, "suppressed");
    expect((await pgAlertStore.listOpen()).find((x) => x.id === a.id)).toMatchObject({ notification: "suppressed" });
    await pgAlertStore.pruneResolved(new Date("2028-01-01T00:00:00Z"));
    const left = await client.query("SELECT count(*)::int AS n, count(resolved_at)::int AS resolved FROM alerts");
    expect(left.rows[0]).toEqual({ n: 101, resolved: 0 });
  });
});
