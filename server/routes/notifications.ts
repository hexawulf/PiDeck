import type { Express, RequestHandler } from "express";
import { audit } from "../services/audit";
import { auditActor } from "../middleware/audit-actor";
import { notificationChannelCreateSchema, notificationChannelUpdateSchema } from "@shared/schema";
import {
  hubNotifications,
  notifyEgressOptions,
  pgNotificationStore,
  splitKumaPushUrl,
  toChannelView,
  toDeliveryView,
  validateNotificationUrlSyntax,
  type EgressPolicyOptions,
  type NotificationDispatcher,
  type NotificationStore,
} from "../services/notifications";

export type NotificationRouteDeps = {
  store?: NotificationStore;
  dispatcher?: NotificationDispatcher;
  egressOptions?: () => EgressPolicyOptions;
  now?: () => Date;
};

function parsePositiveId(raw: string | string[] | undefined): number | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// Kuma: the URL keeps "<base>/api/push/", the token moves into the (masked) secret.
const KUMA_URL_ERROR = "Paste the Uptime Kuma push URL (https://…/api/push/<token>)";
const KUMA_TOKEN_ERROR = "The Kuma push URL needs its push token (https://…/api/push/<token>)";

/** Same receiver? Its server; for Kuma also the path in front of /api/push/. */
function sameTarget(type: string, a: string, b: string): boolean {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.origin === y.origin && (type !== "kuma" || x.pathname === y.pathname);
  } catch {
    return false;
  }
}
const SECRET_AGAIN_ERROR = "The saved secret belongs to the previous receiver. Enter the secret again, or remove it.";

const cleanSecret = (raw: string | null | undefined) => (raw && raw.trim().length > 0 ? raw : null);

export function registerNotificationRoutes(
  app: Express,
  requireAuth: RequestHandler,
  deps: NotificationRouteDeps = {},
) {
  const store = deps.store ?? pgNotificationStore;
  const dispatcher = deps.dispatcher ?? hubNotifications();
  const egressOptions = deps.egressOptions ?? (() => notifyEgressOptions());
  const now = deps.now ?? (() => new Date());

  app.get("/api/notifications/channels", requireAuth, async (_req, res) => {
    try {
      const channels = await store.listChannels();
      res.json({ channels: channels.map(toChannelView) });
    } catch (error) {
      console.error("[notifications] list channels failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to list notification channels" });
    }
  });

  app.post("/api/notifications/channels", requireAuth, async (req, res) => {
    const parsed = notificationChannelCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid notification channel", errors: parsed.error.issues });
    }
    let url = parsed.data.url;
    let secret = cleanSecret(parsed.data.secret);
    if (parsed.data.type === "kuma") {
      const kuma = splitKumaPushUrl(url);
      if (!kuma) return res.status(400).json({ message: KUMA_URL_ERROR });
      url = kuma.base;
      secret = kuma.token ?? secret;
      if (!secret) return res.status(400).json({ message: KUMA_TOKEN_ERROR });
    }
    const urlCheck = validateNotificationUrlSyntax(url, egressOptions());
    if (!urlCheck.ok) {
      return res.status(400).json({ message: urlCheck.error });
    }
    try {
      const created = await store.createChannel(
        {
          name: parsed.data.name,
          type: parsed.data.type,
          url,
          secret,
          enabled: parsed.data.enabled,
        },
        now(),
      );
      audit({ area: "notification-channel", action: "create", fields: { id: created.id, type: created.type }, result: "ok" }, auditActor(req));
      res.status(201).json({ channel: toChannelView(created) });
    } catch (error) {
      if (error instanceof Error && error.message.includes("Maximum number")) {
        return res.status(429).json({ message: error.message });
      }
      console.error("[notifications] create channel failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to create notification channel" });
    }
  });

  app.put("/api/notifications/channels/:id", requireAuth, async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (id === null) return res.status(400).json({ message: "Invalid channel id" });
    const parsed = notificationChannelUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid notification channel update", errors: parsed.error.issues });
    }
    try {
      const patch: Parameters<NotificationStore["updateChannel"]>[1] = {};
      if (parsed.data.name !== undefined) patch.name = parsed.data.name;
      if (parsed.data.type !== undefined) patch.type = parsed.data.type;
      if (parsed.data.url !== undefined) patch.url = parsed.data.url;
      if (parsed.data.enabled !== undefined) patch.enabled = parsed.data.enabled;
      // Preserve existing secret unless caller explicitly passed a new value or null/"".
      if (parsed.data.secret !== undefined) patch.secret = cleanSecret(parsed.data.secret);

      const touchesTarget = parsed.data.type !== undefined || parsed.data.url !== undefined || parsed.data.secret !== undefined;
      if (touchesTarget) {
        const existing = await store.getChannel(id);
        if (!existing) return res.status(404).json({ message: "Notification channel not found" });
        if ((patch.type ?? existing.type) === "kuma") {
          const kuma = splitKumaPushUrl(patch.url ?? existing.url);
          if (!kuma) return res.status(400).json({ message: KUMA_URL_ERROR });
          if (patch.url !== undefined || patch.type !== undefined) patch.url = kuma.base;
          if (kuma.token) patch.secret = kuma.token;
          const finalSecret = patch.secret !== undefined ? patch.secret : existing.secret;
          if (!finalSecret) return res.status(400).json({ message: KUMA_TOKEN_ERROR });
        }
        if (patch.url !== undefined) {
          const urlCheck = validateNotificationUrlSyntax(patch.url, egressOptions());
          if (!urlCheck.ok) return res.status(400).json({ message: urlCheck.error });
        }
        // A masked secret must not travel to a server its owner never gave it to.
        const type = patch.type ?? existing.type;
        if (existing.secret && patch.secret === undefined && (type !== existing.type || !sameTarget(type, patch.url ?? existing.url, existing.url))) {
          return res.status(400).json({ message: SECRET_AGAIN_ERROR });
        }
      }
      const updated = await store.updateChannel(id, patch, now());
      if (!updated) return res.status(404).json({ message: "Notification channel not found" });
      // Field names only: never the URL (it can hold a token) or the secret.
      audit({ area: "notification-channel", action: "update", fields: { id, type: updated.type, fields: Object.keys(patch).join(",") || "-" }, result: "ok" }, auditActor(req));
      res.json({ channel: toChannelView(updated) });
    } catch (error) {
      console.error("[notifications] update channel failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to update notification channel" });
    }
  });

  app.delete("/api/notifications/channels/:id", requireAuth, async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (id === null) return res.status(400).json({ message: "Invalid channel id" });
    try {
      const deleted = await store.deleteChannel(id);
      if (!deleted) return res.status(404).json({ message: "Notification channel not found" });
      audit({ area: "notification-channel", action: "delete", fields: { id }, result: "ok" }, auditActor(req));
      res.json({ ok: true });
    } catch (error) {
      console.error("[notifications] delete channel failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to delete notification channel" });
    }
  });

  app.post("/api/notifications/channels/:id/test", requireAuth, async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (id === null) return res.status(400).json({ message: "Invalid channel id" });
    try {
      const delivery = await dispatcher.sendTest(id);
      if (!delivery) return res.status(404).json({ message: "Notification channel not found" });
      audit({ area: "notification-channel", action: "test", fields: { id }, result: delivery.status }, auditActor(req));
      res.json({ ok: delivery.status === "sent", delivery: toDeliveryView(delivery) });
    } catch (error) {
      console.error("[notifications] test delivery failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to send test notification" });
    }
  });

  app.get("/api/notifications/deliveries", requireAuth, async (req, res) => {
    const rawChannelId = typeof req.query.channelId === "string" ? req.query.channelId : undefined;
    const channelId = rawChannelId !== undefined ? parsePositiveId(rawChannelId) : undefined;
    if (rawChannelId !== undefined && channelId === null) {
      return res.status(400).json({ message: "Invalid channelId query parameter" });
    }
    try {
      const [channels, deliveries] = await Promise.all([
        store.listChannels(),
        store.listDeliveries({ channelId: channelId ?? undefined, limit: 50 }),
      ]);
      const names = new Map(channels.map((c) => [c.id, c.name]));
      res.json({
        deliveries: deliveries.map((d) => toDeliveryView(d, names.get(d.channelId))),
      });
    } catch (error) {
      console.error("[notifications] list deliveries failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to list notification deliveries" });
    }
  });
}
