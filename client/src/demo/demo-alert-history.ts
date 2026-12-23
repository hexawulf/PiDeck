// The demo's alert history: the alerts of now, and made-up ones of the last 90 days.
// Loaded on demand (its own chunk). The same time gives the same list.
import { ALERT_CSV_HEADER, alertCsvLine, type AlertHistoryItem } from "@shared/alert-csv";
import { CSV_BOM } from "@shared/csv";
import { getDemoAlerts, getDemoHosts } from "@shared/demo-fleet";
import { createPrng, hashSeed } from "@shared/demo-fleet/prng";

const HOUR_MS = 3_600_000;
const DAYS = 90;
const KINDS = [
  { hostId: "pi-media", type: "temperature", severity: "warning", message: "Temperature above 70 °C", minutes: 12 },
  { hostId: "vps-edge", type: "offline", severity: "critical", message: "Not answering", minutes: 6 },
  { hostId: "nas", type: "disk", severity: "warning", message: "Disk usage above 90%", minutes: 300 },
  { hostId: "pi-media", type: "service:media-sync.service", severity: "critical", message: "media-sync.service is failed", minutes: 95 },
  { hostId: "local", type: "service:nginx.service", severity: "critical", message: "nginx.service is inactive", minutes: 4 },
] as const;

function allAlerts(nowMs: number, seed: number, hostCount: number): AlertHistoryItem[] {
  const labels = new Map<string, string>(getDemoHosts(nowMs, hostCount).map((h) => [h.id, h.label]));
  const labelOf = (id: string) => labels.get(id) ?? id;
  const now = getDemoAlerts(nowMs, seed).map(({ suppressed: _s, ...a }): AlertHistoryItem => ({ ...a, notification: "sent" }));
  const past: AlertHistoryItem[] = [];
  // one slot of six hours each, counted from 1970: a slot keeps its alert while time goes on
  const slot = Math.floor(nowMs / (6 * HOUR_MS));
  for (let i = slot - 2; i > slot - DAYS * 4; i--) {
    const rnd = createPrng(hashSeed(seed ^ i, "alert-history"));
    if (rnd() < 0.35) continue;
    const kind = KINDS[Math.floor(rnd() * KINDS.length)];
    const start = i * 6 * HOUR_MS + Math.floor(rnd() * 5 * 60) * 60_000;
    const p = rnd();
    past.push({
      id: i, hostId: kind.hostId, hostLabel: labelOf(kind.hostId), type: kind.type, severity: kind.severity, message: kind.message,
      startedAt: new Date(start).toISOString(),
      resolvedAt: new Date(start + Math.round(kind.minutes * (0.5 + rnd()) * 60_000)).toISOString(),
      notification: p < 0.85 ? "sent" : p < 0.95 ? "suppressed" : "failed",
    });
  }
  return [...now, ...past].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.id - a.id);
}

function filtered(q: URLSearchParams, nowMs: number, seed: number, hostCount: number): AlertHistoryItem[] {
  const [host, type, severity, from, to] = ["host", "type", "severity", "from", "to"].map((k) => q.get(k));
  return allAlerts(nowMs, seed, hostCount).filter((a) =>
    (!host || a.hostId === host) && (!type || (type === "service" ? a.type.startsWith("service:") : a.type === type)) && (!severity || a.severity === severity) &&
    (!from || a.resolvedAt === null || Date.parse(a.resolvedAt) >= Date.parse(from)) && (!to || Date.parse(a.startedAt) <= Date.parse(to)));
}

export function getDemoAlertHistory(q: URLSearchParams, nowMs: number, seed: number, hostCount: number) {
  const all = filtered(q, nowMs, seed, hostCount);
  const offset = Number(q.get("before") ?? 0) || 0;
  const items = all.slice(offset, offset + 50);
  const hosts = [...new Map(allAlerts(nowMs, seed, hostCount).map((a) => [a.hostId, { id: a.hostId, label: a.hostLabel }])).values()].sort((a, b) => a.id.localeCompare(b.id));
  return { items, next: offset + 50 < all.length ? String(offset + 50) : null, total: offset ? null : all.length, hosts: offset ? null : hosts };
}

export const getDemoAlertCsv = (q: URLSearchParams, nowMs: number, seed: number, hostCount: number): string =>
  CSV_BOM + ALERT_CSV_HEADER + filtered(q, nowMs, seed, hostCount).map(alertCsvLine).join("");
