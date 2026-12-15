// Persistence and secret-safe views for notification channels & deliveries.
import type {
  NotificationChannelRow,
  NotificationChannelType,
  NotificationChannelView,
  NotificationDeliveryRow,
  NotificationDeliveryView,
} from "@shared/schema";
import { redactLine } from "../agent-logs/redact";

export const MAX_CHANNELS = 20;
export const MAX_DELIVERIES_PER_CHANNEL = 50;

export type CreateChannelInput = {
  name: string;
  type: NotificationChannelType;
  url: string;
  secret: string | null;
  enabled: boolean;
};

export type UpdateChannelInput = Partial<{
  name: string;
  type: NotificationChannelType;
  url: string;
  secret: string | null;
  enabled: boolean;
}>;

export type NewDeliveryInput = {
  channelId: number;
  alertId: number | null;
  event: "opened" | "resolved" | "test" | "state";
  hostId: string;
  alertType: string;
  status: "sent" | "failed" | "suppressed" | "rate_limited";
  httpStatus: number | null;
  attempts: number;
  error: string | null;
  createdAt: Date;
};

export interface NotificationStore {
  listChannels(): Promise<NotificationChannelRow[]>;
  getChannel(id: number): Promise<NotificationChannelRow | null>;
  createChannel(input: CreateChannelInput, at: Date): Promise<NotificationChannelRow>;
  updateChannel(id: number, patch: UpdateChannelInput, at: Date): Promise<NotificationChannelRow | null>;
  deleteChannel(id: number): Promise<boolean>;
  hasSentDelivery(channelId: number, alertId: number, event: "opened" | "resolved"): Promise<boolean>;
  recordDelivery(input: NewDeliveryInput): Promise<NotificationDeliveryRow>;
  listDeliveries(opts?: { channelId?: number | undefined; limit?: number | undefined }): Promise<NotificationDeliveryRow[]>;
}

/** Never expose the raw secret in any API response, log, or diagnostic output. */
export function toChannelView(row: NotificationChannelRow): NotificationChannelView {
  return {
    id: row.id,
    name: row.name,
    type: row.type as NotificationChannelType,
    url: row.url,
    hasSecret: Boolean(row.secret && row.secret.length > 0),
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toDeliveryView(row: NotificationDeliveryRow, channelName?: string): NotificationDeliveryView {
  return {
    id: row.id,
    channelId: row.channelId,
    ...(channelName ? { channelName } : {}),
    alertId: row.alertId,
    event: row.event as NotificationDeliveryView["event"],
    hostId: row.hostId,
    alertType: row.alertType,
    status: row.status as NotificationDeliveryView["status"],
    httpStatus: row.httpStatus,
    attempts: row.attempts,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

export function scrubNotificationError(raw: string | null | undefined, secret?: string | null): string | null {
  if (!raw) return null;
  let text = raw.replace(/[\r\n]+/g, " ").trim();
  if (secret && secret.length > 0) {
    text = text.split(secret).join("[REDACTED]");
  }
  text = redactLine(text).text;
  return text.slice(0, 240);
}

async function tables() {
  const [{ getDb }, schema, drizzle] = await Promise.all([
    import("../../db"),
    import("@shared/schema"),
    import("drizzle-orm"),
  ]);
  return {
    db: getDb(),
    channels: schema.notificationChannels,
    deliveries: schema.notificationDeliveries,
    ...drizzle,
  };
}

export const pgNotificationStore: NotificationStore = {
  async listChannels() {
    const { db, channels, asc } = await tables();
    return db.select().from(channels).orderBy(asc(channels.id));
  },
  async getChannel(id) {
    const { db, channels, eq } = await tables();
    const [row] = await db.select().from(channels).where(eq(channels.id, id)).limit(1);
    return row ?? null;
  },
  async createChannel(input, at) {
    const { db, channels } = await tables();
    const existing = await db.select({ id: channels.id }).from(channels);
    if (existing.length >= MAX_CHANNELS) throw new Error("Maximum number of notification channels reached");
    const [row] = await db.insert(channels).values({
      name: input.name,
      type: input.type,
      url: input.url,
      secret: input.secret,
      enabled: input.enabled,
      createdAt: at,
      updatedAt: at,
    }).returning();
    return row;
  },
  async updateChannel(id, patch, at) {
    const { db, channels, eq } = await tables();
    const set: Record<string, unknown> = { updatedAt: at };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.type !== undefined) set.type = patch.type;
    if (patch.url !== undefined) set.url = patch.url;
    if (patch.secret !== undefined) set.secret = patch.secret;
    if (patch.enabled !== undefined) set.enabled = patch.enabled;
    const [row] = await db.update(channels).set(set).where(eq(channels.id, id)).returning();
    return row ?? null;
  },
  async deleteChannel(id) {
    const { db, channels, eq } = await tables();
    const rows = await db.delete(channels).where(eq(channels.id, id)).returning({ id: channels.id });
    return rows.length > 0;
  },
  async hasSentDelivery(channelId, alertId, event) {
    const { db, deliveries, and, eq } = await tables();
    const rows = await db.select({ id: deliveries.id }).from(deliveries).where(
      and(
        eq(deliveries.channelId, channelId),
        eq(deliveries.alertId, alertId),
        eq(deliveries.event, event),
        eq(deliveries.status, "sent"),
      ),
    ).limit(1);
    return rows.length > 0;
  },
  async recordDelivery(input) {
    const { db, deliveries, and, eq, desc, notInArray } = await tables();
    const [row] = await db.insert(deliveries).values(input).returning();
    // Keep only the last MAX_DELIVERIES_PER_CHANNEL rows per channel.
    const keep = await db.select({ id: deliveries.id }).from(deliveries)
      .where(eq(deliveries.channelId, input.channelId))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(MAX_DELIVERIES_PER_CHANNEL);
    if (keep.length >= MAX_DELIVERIES_PER_CHANNEL) {
      await db.delete(deliveries).where(
        and(
          eq(deliveries.channelId, input.channelId),
          notInArray(deliveries.id, keep.map((k) => k.id)),
        ),
      );
    }
    return row;
  },
  async listDeliveries(opts = {}) {
    const { db, deliveries, eq, desc } = await tables();
    const limit = Math.min(Math.max(opts.limit ?? MAX_DELIVERIES_PER_CHANNEL, 1), 200);
    const q = db.select().from(deliveries);
    if (opts.channelId !== undefined) {
      return q.where(eq(deliveries.channelId, opts.channelId)).orderBy(desc(deliveries.createdAt), desc(deliveries.id)).limit(limit);
    }
    return q.orderBy(desc(deliveries.createdAt), desc(deliveries.id)).limit(limit);
  },
};

export function memoryNotificationStore(): NotificationStore & { channels: NotificationChannelRow[]; deliveries: NotificationDeliveryRow[] } {
  const channels: NotificationChannelRow[] = [];
  const deliveries: NotificationDeliveryRow[] = [];
  let nextChannelId = 1;
  let nextDeliveryId = 1;

  return {
    channels,
    deliveries,
    async listChannels() { return channels.map((c) => ({ ...c })); },
    async getChannel(id) {
      const c = channels.find((x) => x.id === id);
      return c ? { ...c } : null;
    },
    async createChannel(input, at) {
      if (channels.length >= MAX_CHANNELS) throw new Error("Maximum number of notification channels reached");
      const row: NotificationChannelRow = {
        id: nextChannelId++,
        name: input.name,
        type: input.type,
        url: input.url,
        secret: input.secret,
        enabled: input.enabled,
        createdAt: new Date(at),
        updatedAt: new Date(at),
      };
      channels.push(row);
      return { ...row };
    },
    async updateChannel(id, patch, at) {
      const c = channels.find((x) => x.id === id);
      if (!c) return null;
      if (patch.name !== undefined) c.name = patch.name;
      if (patch.type !== undefined) c.type = patch.type;
      if (patch.url !== undefined) c.url = patch.url;
      if (patch.secret !== undefined) c.secret = patch.secret;
      if (patch.enabled !== undefined) c.enabled = patch.enabled;
      c.updatedAt = new Date(at);
      return { ...c };
    },
    async deleteChannel(id) {
      const idx = channels.findIndex((x) => x.id === id);
      if (idx === -1) return false;
      channels.splice(idx, 1);
      for (let i = deliveries.length - 1; i >= 0; i--) {
        if (deliveries[i].channelId === id) deliveries.splice(i, 1);
      }
      return true;
    },
    async hasSentDelivery(channelId, alertId, event) {
      return deliveries.some((d) => d.channelId === channelId && d.alertId === alertId && d.event === event && d.status === "sent");
    },
    async recordDelivery(input) {
      const row: NotificationDeliveryRow = { ...input, id: nextDeliveryId++ };
      deliveries.push(row);
      const forChan = deliveries
        .filter((d) => d.channelId === input.channelId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
      if (forChan.length > MAX_DELIVERIES_PER_CHANNEL) {
        const dropIds = new Set(forChan.slice(MAX_DELIVERIES_PER_CHANNEL).map((d) => d.id));
        for (let i = deliveries.length - 1; i >= 0; i--) {
          if (dropIds.has(deliveries[i].id)) deliveries.splice(i, 1);
        }
      }
      return { ...row };
    },
    async listDeliveries(opts = {}) {
      const limit = Math.min(Math.max(opts.limit ?? MAX_DELIVERIES_PER_CHANNEL, 1), 200);
      return deliveries
        .filter((d) => opts.channelId === undefined || d.channelId === opts.channelId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
        .slice(0, limit)
        .map((d) => ({ ...d }));
    },
  };
}
