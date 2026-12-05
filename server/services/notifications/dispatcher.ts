// Alert notification dispatcher: quiet-window suppression, dedupe, rate limit,
// bounded retries, and DNS-pinned SSRF-guarded delivery.
import type { NotificationChannelRow, NotificationChannelType, NotificationDeliveryRow } from "@shared/schema";
import type { Alert } from "../alerts";
import { activeQuietWindows, isQuiet, type QuietWindowView } from "../alert-policies";
import { getNotificationAdapter, type NotificationPayload } from "./adapters";
import { notifyEgressOptions, sendPinnedNotificationRequest, type EgressPolicyOptions, type EgressResult } from "./egress";
import { pgNotificationStore, scrubNotificationError, type NotificationStore } from "./store";

export const MAX_ATTEMPTS = 3;
export const DEFAULT_RATE_LIMIT_PER_MIN = 10;
const DEFAULT_RETRY_DELAYS_MS = [300, 900];

export type DispatcherOptions = {
  store?: NotificationStore;
  now?: () => Date;
  egressOptions?: () => EgressPolicyOptions;
  send?: (
    url: string,
    input: { method?: "POST"; headers: Record<string, string>; body: string },
    opts?: EgressPolicyOptions,
  ) => Promise<EgressResult>;
  loadQuietWindows?: (at: Date) => Promise<QuietWindowView[]>;
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  maxPerMinute?: number;
  logger?: Pick<Console, "info" | "warn" | "error">;
};

export function createNotificationDispatcher(opts: DispatcherOptions = {}) {
  const store = opts.store ?? pgNotificationStore;
  const now = opts.now ?? (() => new Date());
  const egressOptions = opts.egressOptions ?? (() => notifyEgressOptions());
  const send = opts.send ?? sendPinnedNotificationRequest;
  const loadQuietWindows = opts.loadQuietWindows ?? activeQuietWindows;
  const retryDelays = opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxPerMinute = opts.maxPerMinute ?? DEFAULT_RATE_LIMIT_PER_MIN;
  const logger = opts.logger ?? console;

  // Per-channel sliding window of delivery timestamps (ms) for rate limiting.
  const recentSends = new Map<number, number[]>();

  function allowChannelSend(channelId: number, t: number): boolean {
    const cutoff = t - 60_000;
    const list = (recentSends.get(channelId) ?? []).filter((ts) => ts > cutoff);
    if (list.length >= maxPerMinute) {
      recentSends.set(channelId, list);
      return false;
    }
    list.push(t);
    recentSends.set(channelId, list);
    return true;
  }

  async function deliverToChannel(
    channel: NotificationChannelRow,
    payload: NotificationPayload,
    options: { skipDedupe?: boolean; skipQuietCheck?: boolean } = {},
  ): Promise<NotificationDeliveryRow | null> {
    const at = now();

    if (!options.skipDedupe && payload.alertId !== null && (payload.event === "opened" || payload.event === "resolved")) {
      const alreadySent = await store.hasSentDelivery(channel.id, payload.alertId, payload.event);
      if (alreadySent) return null;
    }

    if (!options.skipQuietCheck && payload.event !== "test") {
      const windows = await loadQuietWindows(at);
      if (isQuiet(windows, payload.hostId)) {
        return store.recordDelivery({
          channelId: channel.id,
          alertId: payload.alertId,
          event: payload.event,
          hostId: payload.hostId,
          alertType: payload.alertType,
          status: "suppressed",
          httpStatus: null,
          attempts: 0,
          error: "Suppressed by active quiet window",
          createdAt: at,
        });
      }
    }

    if (!allowChannelSend(channel.id, at.getTime())) {
      return store.recordDelivery({
        channelId: channel.id,
        alertId: payload.alertId,
        event: payload.event,
        hostId: payload.hostId,
        alertType: payload.alertType,
        status: "rate_limited",
        httpStatus: null,
        attempts: 0,
        error: `Rate limit exceeded (max ${maxPerMinute}/min per channel)`,
        createdAt: at,
      });
    }

    const adapter = getNotificationAdapter(channel.type as NotificationChannelType);
    const req = adapter.buildRequest(
      {
        id: channel.id,
        name: channel.name,
        type: channel.type as NotificationChannelType,
        url: channel.url,
        secret: channel.secret,
        enabled: channel.enabled,
      },
      payload,
    );

    const eOpts = egressOptions();
    let attempts = 0;
    let lastResult: EgressResult = { ok: false, status: null, error: "Not attempted", retryable: false };

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      attempts = attempt;
      lastResult = await send(channel.url, { method: "POST", headers: req.headers, body: req.body }, eOpts);
      if (lastResult.ok || !lastResult.retryable || attempt === MAX_ATTEMPTS) break;
      const delay = retryDelays[attempt - 1] ?? 500;
      if (delay > 0) await sleep(delay);
    }

    const safeError = lastResult.ok ? null : scrubNotificationError(lastResult.error, channel.secret);
    if (!lastResult.ok) {
      logger.warn(`[notifications] channel=${channel.id} event=${payload.event} host=${payload.hostId} failed after ${attempts} attempt(s): ${safeError}`);
    }

    return store.recordDelivery({
      channelId: channel.id,
      alertId: payload.alertId,
      event: payload.event,
      hostId: payload.hostId,
      alertType: payload.alertType,
      status: lastResult.ok ? "sent" : "failed",
      httpStatus: lastResult.status,
      attempts,
      error: safeError,
      createdAt: now(),
    });
  }

  return {
    async dispatchAlert(event: "opened" | "resolved", alert: Alert, hostLabel = alert.hostId): Promise<NotificationDeliveryRow[]> {
      const channels = (await store.listChannels()).filter((c) => c.enabled);
      if (channels.length === 0) return [];
      const payload: NotificationPayload = {
        event,
        alertId: alert.id,
        hostId: alert.hostId,
        hostLabel,
        alertType: alert.type,
        severity: alert.severity,
        message: alert.message || (event === "resolved" ? `${alert.type} alert resolved` : `${alert.type} alert opened`),
        timestamp: now().toISOString(),
      };
      const results = await Promise.all(
        channels.map((ch) =>
          deliverToChannel(ch, payload).catch((err) => {
            logger.error(`[notifications] channel=${ch.id} unexpected error:`, scrubNotificationError(err instanceof Error ? err.message : "unknown", ch.secret));
            return null;
          }),
        ),
      );
      return results.filter((r): r is NotificationDeliveryRow => r !== null);
    },

    async sendTest(channelId: number): Promise<NotificationDeliveryRow | null> {
      const channel = await store.getChannel(channelId);
      if (!channel) return null;
      const payload: NotificationPayload = {
        event: "test",
        alertId: null,
        hostId: "local",
        hostLabel: "PiDeck Hub",
        alertType: "test",
        severity: "info",
        message: `Test notification from PiDeck channel "${channel.name}".`,
        timestamp: now().toISOString(),
      };
      return deliverToChannel(channel, payload, { skipDedupe: true, skipQuietCheck: true });
    },
  };
}

export type NotificationDispatcher = ReturnType<typeof createNotificationDispatcher>;
