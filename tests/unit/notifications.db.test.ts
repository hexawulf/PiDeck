// DB-gated notification store tests under TimeZone=Asia/Taipei.
// Needs PIDECK_TEST_PG_URL (see tests/db/pg-helpers.ts); skipped otherwise.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { migrate } from "../../scripts/migrate-core.mjs";
import { connect, dbUrl, dropDb, hasPg, PROD_TZ, quiet, scratchDb } from "../db/pg-helpers";

if (!hasPg) console.warn("[notifications.db.test] PIDECK_TEST_PG_URL not set: notification DB tests skipped");

let name = "";
let client: pg.Client;
let mod: typeof import("../../server/services/notifications");

beforeAll(async () => {
  if (!hasPg) return;
  name = await scratchDb("pideck_notif");
  client = await connect(dbUrl(name));
  await client.query(`ALTER DATABASE "${name}" SET TimeZone = '${PROD_TZ}'`);
  await migrate(client, { log: quiet });
  process.env.DATABASE_URL = dbUrl(name);
  mod = await import("../../server/services/notifications");
});

afterAll(async () => {
  if (!hasPg) return;
  await client?.end().catch(() => {});
  if (name) await dropDb(name);
});

describe.skipIf(!hasPg)("pgNotificationStore under TimeZone=Asia/Taipei", () => {
  it("persists channels with timestamptz, deduplicates deliveries, caps at 50 per channel, and cascades deletes", async () => {
    const { pgNotificationStore, toChannelView } = mod;
    const t0 = new Date("2026-12-05T16:00:00.000Z");
    const canary = "pg-notify-secret-canary";
    const ch = await pgNotificationStore.createChannel(
      { name: "Ops Webhook", type: "webhook", url: "https://hooks.example.org/pideck", secret: canary, enabled: true },
      t0,
    );
    expect(ch.id).toBeGreaterThan(0);
    expect(ch.createdAt.toISOString()).toBe(t0.toISOString());
    expect(JSON.stringify(toChannelView(ch))).not.toContain(canary);

    const cols = await client.query(
      `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'notification_deliveries' AND column_name = 'created_at'`,
    );
    expect(cols.rows[0].data_type).toBe("timestamp with time zone");

    expect(await pgNotificationStore.hasSentDelivery(ch.id, 42, "opened")).toBe(false);
    await pgNotificationStore.recordDelivery({
      channelId: ch.id,
      alertId: 42,
      event: "opened",
      hostId: "pi-media",
      alertType: "temperature",
      status: "sent",
      httpStatus: 200,
      attempts: 1,
      error: null,
      createdAt: t0,
    });
    expect(await pgNotificationStore.hasSentDelivery(ch.id, 42, "opened")).toBe(true);
    expect(await pgNotificationStore.hasSentDelivery(ch.id, 42, "resolved")).toBe(false);

    // Insert 55 more deliveries and verify table prunes to 50 for this channel.
    for (let i = 1; i <= 55; i++) {
      await pgNotificationStore.recordDelivery({
        channelId: ch.id,
        alertId: null,
        event: "test",
        hostId: "local",
        alertType: "test",
        status: "sent",
        httpStatus: 200,
        attempts: 1,
        error: null,
        createdAt: new Date(t0.getTime() + i * 1000),
      });
    }
    const rows = await pgNotificationStore.listDeliveries({ channelId: ch.id, limit: 100 });
    expect(rows).toHaveLength(50);

    // Cascade delete removes deliveries too.
    expect(await pgNotificationStore.deleteChannel(ch.id)).toBe(true);
    expect(await pgNotificationStore.listDeliveries({ channelId: ch.id })).toHaveLength(0);
  });
});
