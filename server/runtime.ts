// The hub's shared state: host registry/status, alerts, and the sampler's
// newest sample per host. Hub only: the agent never imports this (it pulls in
// the database-backed alert store).
import { createHostHub, type HostHub } from "./hosts";
import { alertDays, historyHours, offlineAlertMinutes, parseHosts, rollupDays, serviceAlertMinutes, warnCleartextHosts } from "./config";
import type { CompactService } from "./services/systemd";
import { createAlertManager, type AlertManager } from "./services/alerts";
import type { LiveChannel } from "./services/live-channel";
import { hubNotifications } from "./services/notifications";

/** What the sampler last computed for a host (the overview's numbers). */
export type LastSample = {
  at: string; // ISO
  cpu: number | null;
  memory: number | null;
  temperature: number | null;
  diskUsage: number | null;
  diskReadKBs: number | null;
  diskWriteKBs: number | null;
  rxKBs: number | null;
  txKBs: number | null;
};

export type HubRuntime = {
  hostHub: HostHub;
  alerts: AlertManager;
  lastSample: Map<string, LastSample>;
  historyHours: number;
  rollupDays: number;
  /** PIDECK_ALERT_DAYS (4.1). */
  alertDays: number;
  offlineMinutes: number;
  /** PIDECK_SERVICE_ALERT_MINUTES (2.8). */
  serviceMinutes: number;
  /** Each host's systemd units from its latest sample (overview chip). */
  lastServices: Map<string, CompactService[]>;
  /** Open GET /api/stream connections (S3); set once the routes are registered. */
  live?: LiveChannel;
};

let runtime: HubRuntime | null = null;

export function hubRuntime(): HubRuntime {
  if (!runtime) {
    const hosts = parseHosts();
    warnCleartextHosts(hosts);
    const hostHub = createHostHub({ hosts });
    const notifications = hubNotifications();
    const alerts = createAlertManager({
      onTransition: (event, alert) => {
        void notifications.dispatchAlert(event, alert, hostHub.label(alert.hostId)).catch((err) => {
          console.error("[notifications] dispatch failed:", err instanceof Error ? err.message : "unknown");
        });
      },
    });
    notifications.onResult((id, result) => alerts.setNotification(id, result));
    runtime = {
      hostHub,
      alerts,
      lastSample: new Map(),
      historyHours: historyHours(),
      rollupDays: rollupDays(),
      alertDays: alertDays(),
      offlineMinutes: offlineAlertMinutes(),
      serviceMinutes: serviceAlertMinutes(),
      lastServices: new Map(),
    };
  }
  return runtime;
}
