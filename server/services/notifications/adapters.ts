// Notification channel adapters (webhook, ntfy, Uptime Kuma push) behind one interface.
import crypto from "crypto";
import type { NotificationChannelType } from "@shared/schema";

export type NotificationPayload = {
  /** "state" (3.2): the whole fleet's alert state, sent to Kuma channels once per sampler tick. */
  event: "opened" | "resolved" | "test" | "state";
  alertId: number | null;
  hostId: string;
  hostLabel: string;
  alertType: string;
  severity: "warning" | "critical" | "info";
  message: string;
  timestamp: string;
  /** Set for event "state": what a Kuma push monitor should show. */
  state?: { status: "up" | "down"; message: string };
};

export type NotificationChannelConfig = {
  id: number;
  name: string;
  type: NotificationChannelType;
  url: string;
  secret: string | null;
  enabled: boolean;
};

export interface NotificationAdapter {
  readonly type: NotificationChannelType;
  buildRequest(channel: NotificationChannelConfig, payload: NotificationPayload): {
    headers: Record<string, string>;
    body: string;
  };
  /** The request URL when it depends on the payload (Kuma: status and msg in the query). Default: channel.url. */
  buildUrl?(channel: NotificationChannelConfig, payload: NotificationPayload): string;
}

const webhookAdapter: NotificationAdapter = {
  type: "webhook",
  buildRequest(channel, payload) {
    const body = JSON.stringify({
      source: "pideck",
      event: payload.event,
      alertId: payload.alertId,
      hostId: payload.hostId,
      hostLabel: payload.hostLabel,
      alertType: payload.alertType,
      severity: payload.severity,
      message: payload.message,
      timestamp: payload.timestamp,
    });
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "User-Agent": "PiDeck-Notifications/3.1",
      "X-PiDeck-Event": payload.event,
    };
    if (channel.secret) {
      const sig = crypto.createHmac("sha256", channel.secret).update(body).digest("hex");
      headers["X-PiDeck-Signature-256"] = `sha256=${sig}`;
    }
    return { headers, body };
  },
};

/** HTTP headers hold Latin-1 only; ntfy decodes RFC 2047 words, so other text ("Büro", "書斎") goes as one. */
function headerText(text: string): string {
  const short = Array.from(text).slice(0, 140).join("");
  return /^[\x20-\x7e]*$/.test(short) ? short : `=?UTF-8?B?${Buffer.from(short, "utf8").toString("base64")}?=`;
}

const ntfyAdapter: NotificationAdapter = {
  type: "ntfy",
  buildRequest(channel, payload) {
    const titlePrefix = payload.event === "resolved" ? "Resolved" : payload.event === "test" ? "Test" : "Alert";
    const title = `[PiDeck] ${titlePrefix}: ${payload.hostLabel} (${payload.alertType})`.replace(/[\r\n]+/g, " ");
    const priority = payload.event === "resolved" || payload.event === "test"
      ? "default"
      : payload.severity === "critical" ? "high" : "default";
    const tags = payload.event === "resolved"
      ? "white_check_mark"
      : payload.event === "test"
        ? "bell"
        : payload.severity === "critical" ? "rotating_light" : "warning";
    const headers: Record<string, string> = {
      "Content-Type": "text/plain; charset=utf-8",
      "User-Agent": "PiDeck-Notifications/3.1",
      Title: headerText(title),
      Priority: priority,
      Tags: tags,
    };
    if (channel.secret) {
      headers.Authorization = `Bearer ${channel.secret}`;
    }
    const body = `${payload.message}\nHost: ${payload.hostLabel} (${payload.hostId}) | Type: ${payload.alertType} | ${payload.timestamp}`;
    return { headers, body };
  },
};

// ---- Uptime Kuma push monitor (3.2) ---------------------------------------
// Kuma's push URL is <base>/api/push/<token>?status=up|down&msg=…&ping=. The token
// is a credential, so PiDeck keeps it in the channel secret (masked like any other
// secret) and stores only "<base>/api/push/" as the URL.

export const KUMA_MSG_MAX = 250;

/** Split a pasted Kuma push URL into its base (ending in /api/push/) and token; null if it is not one. */
export function splitKumaPushUrl(raw: string): { base: string; token: string | null } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const m = /^(.*\/api\/push)(?:\/([^/]+))?\/?$/.exec(url.pathname);
  if (!m) return null;
  let token: string | null = null;
  if (m[2]) {
    try {
      token = decodeURIComponent(m[2]);
    } catch {
      return null;
    }
  }
  return { base: `${url.origin}${m[1]}/`, token };
}

export function kumaPushUrl(base: string, token: string, status: "up" | "down", msg: string): string {
  const url = new URL(`${base.endsWith("/") ? base : `${base}/`}${encodeURIComponent(token)}`);
  url.searchParams.set("status", status);
  url.searchParams.set("msg", msg.replace(/[\r\n]+/g, " ").slice(0, KUMA_MSG_MAX));
  url.searchParams.set("ping", "");
  return url.toString();
}

const kumaAdapter: NotificationAdapter = {
  type: "kuma",
  buildRequest() {
    // Kuma reads everything from the URL; the POST carries no body.
    return { headers: { "User-Agent": "PiDeck-Notifications/3.2" }, body: "" };
  },
  buildUrl(channel, payload) {
    const status = payload.state?.status ?? (payload.event === "opened" ? "down" : "up");
    const msg = payload.state?.message ?? payload.message;
    return kumaPushUrl(channel.url, channel.secret ?? "", status, msg);
  },
};

const ADAPTERS: Record<NotificationChannelType, NotificationAdapter> = {
  webhook: webhookAdapter,
  ntfy: ntfyAdapter,
  kuma: kumaAdapter,
};

export function getNotificationAdapter(type: NotificationChannelType): NotificationAdapter {
  return ADAPTERS[type];
}
