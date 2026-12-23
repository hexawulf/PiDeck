// DB-gated: the alert list cap and ending a quiet window, against real Postgres.
// Needs PIDECK_TEST_PG_URL (see tests/db/pg-helpers.ts); skipped otherwise.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { migrate } from "../../scripts/migrate-core.mjs";
import { connect, dbUrl, dropDb, hasPg, PROD_TZ, quiet, scratchDb } from "../db/pg-helpers";

let name = "";
let client: pg.Client;
beforeAll(async () => {
  if (!hasPg) return;
  name = await scratchDb("pideck_alerts");
  client = await connect(dbUrl(name));
  await client.query(`ALTER DATABASE "${name}" SET TimeZone = '${PROD_TZ}'`);
  await migrate(client, { log: quiet });
  process.env.DATABASE_URL = dbUrl(name);
});
afterAll(async () => {
  if (!hasPg) return;
  await client?.end().catch(() => {});
  if (name) await dropDb(name);
});

describe.skipIf(!hasPg)("alerts and quiet windows in Postgres", () => {
  it("lists the newest 1000 alerts, oldest first (LOGIC-006)", async () => {
    const { pgAlertStore } = await import("../../server/services/alerts");
    await client.query(`INSERT INTO alerts (host_id, type, severity, message, started_at, resolved_at)
      SELECT 'nas', 'disk', 'warning', 'n' || i, timestamptz '2026-12-01Z' + i * interval '1 minute', timestamptz '2026-12-20Z' FROM generate_series(1, 1200) i`);
    const list = await pgAlertStore.listRecent(new Date("2026-12-19T00:00:00Z"));
    expect(list).toHaveLength(1000);
    expect([list[0].message, list[999].message]).toEqual(["n201", "n1200"]);
  });

  it("ends a quiet window once (LOGIC-004)", async () => {
    const { activeQuietWindows, createQuietWindow, deleteQuietWindow } = await import("../../server/services/alert-policies");
    const at = new Date("2026-12-23T00:00:00Z");
    const w = await createQuietWindow({ hostId: "nas", durationMinutes: 60 }, at);
    const other = await createQuietWindow({ durationMinutes: 60 }, at);
    expect(await deleteQuietWindow(w.id)).toBe(true);
    expect(await deleteQuietWindow(w.id)).toBe(false);
    expect((await activeQuietWindows(new Date(at.getTime() + 1000))).map((x) => x.id)).toEqual([other.id]);
  });
});
