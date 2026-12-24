// Alert notification dispatcher: quiet-window suppression, dedupe, rate limit,
// bounded retries, and DNS-pinned SSRF-guarded delivery.
import type { NotificationChannelRow, NotificationChannelType, NotificationDeliveryRow, NotificationResult } from "@shared/schema";
import type { Alert } from "../alerts";
import { outcomeOf, resultOf, type Outcome } from "./result";
import { activeQuietWindows, isQuiet, type QuietWindowView } from "../alert-policies";
import { getNotificationAdapter, KUMA_MSG_MAX, type NotificationPayload } from "./adapters";
import { notifyEgressOptions, sendPinnedNotificationRequest, type EgressPolicyOptions, type EgressResult } from "./egress";
import { pgNotificationStore, scrubNotificationError, type NotificationStore } from "./store";

export const MAX_ATTEMPTS = 3;
/** Messages per minute and channel for one host; all hosts together get CHANNEL_FACTOR times that. */
export const DEFAULT_RATE_LIMIT_PER_MIN = 10;
const CHANNEL_FACTOR = 3;
/** Messages that could not be sent are tried again this often (one try per sampler tick), then given up. */
const MAX_RETRY_TICKS = 30;
const MAX_WAITING = 200;
const MAX_WAITING_PER_HOST = 20;
/** Alerts whose results are kept in memory, for messages that are sent on a later try. */
const MAX_RESULTS = 1000;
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

  // Per-channel sliding window of deliveries for rate limiting. Each host has
  // its own share, so one noisy host cannot use up the budget of the others.
  const recentSends = new Map<number, { at: number; hostId: string }[]>();

  function allowChannelSend(channelId: number, hostId: string, t: number): boolean {
    const list = (recentSends.get(channelId) ?? []).filter((s) => s.at > t - 60_000);
    recentSends.set(channelId, list);
    if (list.length >= maxPerMinute * CHANNEL_FACTOR || list.filter((s) => s.hostId === hostId).length >= maxPerMinute) return false;
    list.push({ at: t, hostId });
    return true;
  }

  // Alert messages that were rate limited or failed, until they are sent.
  type Waiting = { channelId: number; payload: NotificationPayload; tries: number };
  const waiting = new Map<string, Waiting>();
  let retrying = false;
  const waitingKey = (channelId: number, p: NotificationPayload) => `${channelId}|${p.alertId}|${p.event}`;

  function keepForRetry(channelId: number, payload: NotificationPayload) {
    const key = waitingKey(channelId, payload);
    if (waiting.has(key)) return;
    const ofHost = [...waiting.values()].filter((w) => w.payload.hostId === payload.hostId).length;
    if (waiting.size < MAX_WAITING && ofHost < MAX_WAITING_PER_HOST) waiting.set(key, { channelId, payload, tries: 0 });
  }

  type DeliverOptions = {
    skipDedupe?: boolean;
    skipQuietCheck?: boolean;
    skipRateLimit?: boolean;
    /** Decide after the attempt whether to write a delivery row (Kuma state pushes record changes only). */
    shouldRecord?: (ok: boolean) => boolean;
  };

  async function deliverToChannel(
    channel: NotificationChannelRow,
    payload: NotificationPayload,
    options: DeliverOptions = {},
  ): Promise<NotificationDeliveryRow | null> {
    return (await deliver(channel, payload, options)).row;
  }

  async function deliver(
    channel: NotificationChannelRow,
    payload: NotificationPayload,
    options: DeliverOptions = {},
  ): Promise<{ row: NotificationDeliveryRow | null; ok: boolean; limited?: boolean }> {
    const at = now();

    if (!options.skipDedupe && payload.alertId !== null && (payload.event === "opened" || payload.event === "resolved")) {
      const alreadySent = await store.hasSentDelivery(channel.id, payload.alertId, payload.event);
      if (alreadySent) return { row: null, ok: true };
    }

    if (!options.skipQuietCheck && payload.event !== "test") {
      const windows = await loadQuietWindows(at);
      if (isQuiet(windows, payload.hostId)) {
        const row = await store.recordDelivery({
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
        return { row, ok: true };
      }
    }

    if (!options.skipRateLimit && !allowChannelSend(channel.id, payload.hostId, at.getTime())) {
      if (options.shouldRecord && !options.shouldRecord(false)) return { row: null, ok: false, limited: true };
      const row = await store.recordDelivery({
        channelId: channel.id,
        alertId: payload.alertId,
        event: payload.event,
        hostId: payload.hostId,
        alertType: payload.alertType,
        status: "rate_limited",
        httpStatus: null,
        attempts: 0,
        error: `Rate limit exceeded (max ${maxPerMinute}/min per host and channel)`,
        createdAt: at,
      });
      return { row, ok: false };
    }

    const adapter = getNotificationAdapter(channel.type as NotificationChannelType);
    const config = {
      id: channel.id,
      name: channel.name,
      type: channel.type as NotificationChannelType,
      url: channel.url,
      secret: channel.secret,
      enabled: channel.enabled,
    };
    const req = adapter.buildRequest(config, payload);
    const target = adapter.buildUrl ? adapter.buildUrl(config, payload) : channel.url;

    const eOpts = egressOptions();
    let attempts = 0;
    let lastResult: EgressResult = { ok: false, status: null, error: "Not attempted", retryable: false };

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      attempts = attempt;
      lastResult = await send(target, { method: "POST", headers: req.headers, body: req.body }, eOpts);
      if (lastResult.ok || !lastResult.retryable || attempt === MAX_ATTEMPTS) break;
      const delay = retryDelays[attempt - 1] ?? 500;
      if (delay > 0) await sleep(delay);
    }

    const safeError = lastResult.ok ? null : scrubNotificationError(lastResult.error, channel.secret);
    const record = options.shouldRecord ? options.shouldRecord(lastResult.ok) : true;
    if (!lastResult.ok && record) {
      logger.warn(`[notifications] channel=${channel.id} event=${payload.event} host=${payload.hostId} failed after ${attempts} attempt(s): ${safeError}`);
    }

    if (!record) return { row: null, ok: lastResult.ok };
    const row = await store.recordDelivery({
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
    return { row, ok: lastResult.ok };
  }

  // What each channel did with an alert's "opened" message, and who wants to know.
  const results = new Map<number, Map<number, Outcome>>();
  let onResult: (alertId: number, result: NotificationResult) => Promise<void> = async () => {};
  async function report(alertId: number, outcomes: Iterable<readonly [number, Outcome]>) {
    const all = results.get(alertId) ?? new Map<number, Outcome>();
    for (const [channelId, outcome] of outcomes) all.set(channelId, outcome);
    results.delete(alertId);
    results.set(alertId, all);
    if (results.size > MAX_RESULTS) results.delete(results.keys().next().value!);
    await onResult(alertId, resultOf([...all.values()])).catch((err: unknown) => {
      logger.warn(`[notifications] result of alert ${alertId} not stored: ${scrubNotificationError(err instanceof Error ? err.message : "unknown")}`);
    });
  }
  // Held alerts that are being sent now: turn still to come, ended before its turn, or on its way.
  const releasing = new Map<number, "waiting" | "ended" | Promise<unknown>>();

  async function retryRound(openIds: ReadonlySet<number>): Promise<number> {
    const channels = new Map((await store.listChannels()).filter((c) => c.enabled).map((c) => [c.id, c]));
    const order = [...waiting].sort(([, a], [, b]) => Number(b.payload.severity === "critical") - Number(a.payload.severity === "critical"));
    const down = new Set<number>();
    let sent = 0;
    for (const [key, w] of order) {
      const channel = channels.get(w.channelId);
      const stale = w.payload.event === "opened" && !openIds.has(w.payload.alertId ?? -1);
      if (!channel || stale || ++w.tries > MAX_RETRY_TICKS) {
        waiting.delete(key);
        continue;
      }
      if (down.has(w.channelId)) continue;
      const { row, ok, limited } = await deliver(channel, w.payload, { shouldRecord: (success) => success });
      if (ok || row?.status === "suppressed") waiting.delete(key);
      else if (!limited) down.add(w.channelId); // this receiver is down: one attempt per round is enough
      if (ok) sent += 1;
      if ((ok || row?.status === "suppressed") && w.payload.event === "opened" && w.payload.alertId !== null) await report(w.payload.alertId, [[w.channelId, outcomeOf(row)]]);
    }
    return sent;
  }

  // Kuma channels: last pushed state per channel, to record history only on a change.
  const kumaLast = new Map<number, { status: "up" | "down"; alertKeys: string; ok: boolean }>();

  async function dispatchAlert(event: "opened" | "resolved", alert: Alert, hostLabel = alert.hostId): Promise<NotificationDeliveryRow[]> {
    const release = event === "resolved" ? releasing.get(alert.id) : undefined;
    if (release === "waiting") releasing.set(alert.id, "ended");
    if (release instanceof Promise) await release; // first that it opened, then that it is over
    // Nobody was told that it opened (quiet window), so nobody needs to know that it is over.
    else if (event === "resolved" && alert.notification === "suppressed") return [];
    // Kuma channels mirror the whole fleet's state in pushState() instead of per-event messages.
    const channels = (await store.listChannels()).filter((c) => c.enabled && c.type !== "kuma");
    if (channels.length === 0) {
      if (event === "opened") await report(alert.id, []);
      return [];
    }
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
    const outcomes: [number, Outcome][] = [];
    const rows = await Promise.all(
      channels.map((ch) =>
        deliver(ch, payload).then(({ row }) => {
          if (row?.status === "rate_limited" || row?.status === "failed") keepForRetry(ch.id, payload);
          outcomes.push([ch.id, outcomeOf(row)]);
          return row;
        }).catch((err) => {
          logger.error(`[notifications] channel=${ch.id} unexpected error:`, scrubNotificationError(err instanceof Error ? err.message : "unknown", ch.secret));
          outcomes.push([ch.id, "failed"]);
          return null;
        }),
      ),
    );
    if (event === "opened") await report(alert.id, outcomes);
    return rows.filter((r): r is NotificationDeliveryRow => r !== null);
  }

  return {
    dispatchAlert,

    /** Who keeps the results (the alert manager); one listener. */
    onResult(listener: typeof onResult): void {
      onResult = listener;
    },

    /**
     * Send the alerts that opened in a quiet window and are still open now that
     * it is over (called once per sampler tick, and when a window is ended by
     * hand). Critical ones first, and per host no more at once than the limit
     * allows: the others follow with the next tick.
     */
    async releaseQuieted(open: readonly Alert[], labelOf: (hostId: string) => string = (id) => id): Promise<number> {
      // also when only some channels were held back: the others already have it and don't get it twice
      const isHeld = (a: Alert) => a.notification === "suppressed" || [...(results.get(a.id)?.values() ?? [])].includes("suppressed");
      const held = open.filter((a) => isHeld(a) && !releasing.has(a.id));
      if (held.length === 0) return 0;
      for (const a of held) releasing.set(a.id, "waiting");
      try {
        const windows = await loadQuietWindows(now());
        const perHost = new Map<string, number>();
        const due = held
          .filter((a) => !isQuiet(windows, a.hostId))
          .sort((a, b) => Number(b.severity === "critical") - Number(a.severity === "critical") || a.id - b.id)
          .filter((a) => {
            const n = (perHost.get(a.hostId) ?? 0) + 1;
            perHost.set(a.hostId, n);
            return n <= maxPerMinute;
          });
        for (const a of due) {
          if (releasing.get(a.id) === "ended") continue;
          const sending = dispatchAlert("opened", a, labelOf(a.hostId));
          releasing.set(a.id, sending.catch(() => undefined)); // for "resolved" only; an error goes to the caller
          await sending;
        }
        return due.filter((a) => releasing.get(a.id) instanceof Promise).length;
      } finally {
        for (const a of held) releasing.delete(a.id);
      }
    },

    /**
     * Send what could not be sent before (called once per sampler tick), critical
     * alerts first. An "opened" message whose alert is no longer open is dropped.
     * Only a success adds a delivery row; the first failure already has one.
     */
    async retryUndelivered(open: readonly Pick<Alert, "id">[]): Promise<number> {
      if (waiting.size === 0 || retrying) return 0;
      retrying = true;
      try {
        return await retryRound(new Set(open.map((a) => a.id)));
      } finally {
        retrying = false;
      }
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

    /**
     * Push the fleet's alert state to every enabled Kuma channel (called once per
     * sampler tick). Down while any alert is open on a host outside a quiet window,
     * up otherwise. Kuma marks the monitor down when the pushes stop, so a stuck
     * sampler alerts too. A delivery row is written only when the status or the
     * set of open alerts changes, and on the first failure and the recovery.
     */
    async pushState(open: Alert[], labelOf: (hostId: string) => string = (id) => id): Promise<NotificationDeliveryRow[]> {
      const channels = (await store.listChannels()).filter((c) => c.enabled && c.type === "kuma");
      if (channels.length === 0) return [];
      const at = now();
      const windows = await loadQuietWindows(at);
      const active = open.filter((a) => !isQuiet(windows, a.hostId));
      const quietCount = open.length - active.length;
      const status: "up" | "down" = active.length > 0 ? "down" : "up";
      const message = kumaStateMessage(active, quietCount, labelOf);
      const alertKeys = active.map((a) => a.id).sort((x, y) => x - y).join(",");
      const payload: NotificationPayload = {
        event: "state",
        alertId: null,
        hostId: "fleet",
        hostLabel: "Fleet",
        alertType: status === "down" ? `${active.length} open` : "ok",
        severity: status === "up" ? "info" : active.some((a) => a.severity === "critical") ? "critical" : "warning",
        message,
        timestamp: at.toISOString(),
        state: { status, message },
      };
      const rows: NotificationDeliveryRow[] = [];
      for (const ch of channels) {
        const prev = kumaLast.get(ch.id);
        const changed = !prev || prev.status !== status || prev.alertKeys !== alertKeys;
        try {
          const { row, ok } = await deliver(ch, payload, {
            skipDedupe: true,
            skipQuietCheck: true,
            skipRateLimit: true,
            shouldRecord: (ok) => changed || ok !== (prev?.ok ?? true),
          });
          kumaLast.set(ch.id, { status, alertKeys, ok });
          if (row) rows.push(row);
        } catch (err) {
          logger.error(`[notifications] channel=${ch.id} kuma push error:`, scrubNotificationError(err instanceof Error ? err.message : "unknown", ch.secret));
        }
      }
      return rows;
    },
  };
}

/** "2 open alerts: pi5: Temperature above 70 °C (81.2 °C); nas: Disk 92 % full" (Kuma shows it on the monitor). */
export function kumaStateMessage(active: Alert[], quietCount: number, labelOf: (hostId: string) => string): string {
  const quiet = quietCount > 0 ? ` (${quietCount} in quiet windows)` : "";
  if (active.length === 0) return `OK: no open alerts${quiet}`;
  const shown = active.slice(0, 3).map((a) => `${labelOf(a.hostId)}: ${a.message || a.type}`);
  const more = active.length > 3 ? `; +${active.length - 3} more` : "";
  const head = `${active.length} open alert${active.length === 1 ? "" : "s"}: `;
  return `${head}${shown.join("; ")}${more}${quiet}`.replace(/[\r\n]+/g, " ").slice(0, KUMA_MSG_MAX);
}

export type NotificationDispatcher = ReturnType<typeof createNotificationDispatcher>;
