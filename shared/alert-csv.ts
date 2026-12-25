// The alert history as CSV: the same columns from the hub and in /demo.
import { csvLine } from "./csv";

export type AlertHistoryItem = {
  id: number;
  hostId: string;
  hostLabel: string;
  type: string;
  severity: string;
  message: string;
  startedAt: string;
  resolvedAt: string | null;
  notification: string | null;
};

export const ALERT_CSV_HEADER = csvLine(["started", "ended", "duration_seconds", "host", "host_name", "type", "severity", "message", "notification"]);
export const alertCsvLine = (a: AlertHistoryItem): string =>
  csvLine([
    a.startedAt, a.resolvedAt, a.resolvedAt === null ? null : Math.round((Date.parse(a.resolvedAt) - Date.parse(a.startedAt)) / 1000),
    a.hostId, a.hostLabel, a.type, a.severity, a.message, a.notification,
  ]);
