// Notification channel adapters (webhook + ntfy) behind one interface.
import crypto from "crypto";
import type { NotificationChannelType } from "@shared/schema";

export type NotificationPayload = {
  event: "opened" | "resolved" | "test";
  alertId: number | null;
  hostId: string;
  hostLabel: string;
  alertType: string;
  severity: "warning" | "critical" | "info";
  message: string;
  timestamp: string;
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

const ntfyAdapter: NotificationAdapter = {
  type: "ntfy",
  buildRequest(channel, payload) {
    const titlePrefix = payload.event === "resolved" ? "Resolved" : payload.event === "test" ? "Test" : "Alert";
    const title = `[PiDeck] ${titlePrefix}: ${payload.hostLabel} (${payload.alertType})`.replace(/[\r\n]+/g, " ").slice(0, 140);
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
      Title: title,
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

const ADAPTERS: Record<NotificationChannelType, NotificationAdapter> = {
  webhook: webhookAdapter,
  ntfy: ntfyAdapter,
};

export function getNotificationAdapter(type: NotificationChannelType): NotificationAdapter {
  return ADAPTERS[type];
}
