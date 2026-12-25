// The demo's audit log: made-up entries of the last 90 days (its own chunk).
import { AUDIT_CSV_HEADER, AUDIT_OK_RESULTS, auditCsvLine, auditJsonLine, type AuditItem } from "@shared/audit";
import { CSV_BOM } from "@shared/csv";
import { createPrng, hashSeed } from "@shared/demo-fleet/prng";

const HOUR_MS = 3_600_000;
const ADMIN = "admin@example.org";
const KINDS: readonly (readonly [action: string, target: string | null, result: string])[] = [
  ["auth.sign-in", "google", "ok"], ["auth.logout", null, "ok"], ["docker.restart", "jellyfin", "ok"], ["docker.stop", "test-db", "ok"], ["docker.start", "test-db", "error"],
  ["pm2.restart", "web", "ok"], ["cron.run", "/usr/local/bin/backup.sh", "exit:0"], ["cron.run", "/usr/local/bin/sync-photos.sh", "exit:1"], ["system-update.start", null, "ok"],
  ["local-log.read", "nginx_access_log", "ok"], ["local-log.download", "app_backup", "ok"], ["remote-log.read", "pi-media journal_media_sync", "ok"],
  ["quiet-window.create", "host=nas minutes=60", "ok"], ["alert-policy.update", "temperatureThreshold=70 diskThreshold=90", "ok"], ["notification-channel.test", "1", "sent"], ["diagnostic-bundle", "host=vps-edge logs=true", "ok"],
];

function entries(q: URLSearchParams, nowMs: number, seed: number): AuditItem[] {
  const slot = Math.floor(nowMs / (4 * HOUR_MS));
  const all: AuditItem[] = [];
  for (let i = slot - 1; i > slot - 90 * 6; i--) {
    const rnd = createPrng(hashSeed(seed ^ i, "audit"));
    const at = new Date(i * 4 * HOUR_MS + Math.floor(rnd() * 200) * 60_000).toISOString();
    if (rnd() < 0.12) {
      all.push({ id: i, at, actor: null, action: "auth.sign-in", target: "password", result: "invalid_password", address: `203.0.113.${Math.floor(rnd() * 200) + 1}` });
      continue;
    }
    const [action, target, result] = KINDS[Math.floor(rnd() * KINDS.length)];
    all.push({ id: i, at, actor: ADMIN, action, target, result, address: "198.51.100.24" });
  }
  const [area, result, text, from, to] = ["area", "result", "q", "from", "to"].map((k) => q.get(k));
  const ok = (r: string) => (AUDIT_OK_RESULTS as readonly string[]).includes(r);
  return all.filter((a) =>
    (!area || a.action === area || a.action.startsWith(`${area}.`)) && (!result || ok(a.result) === (result === "ok")) &&
    (!text || [a.actor, a.target, a.address].some((v) => v?.toLowerCase().includes(text.toLowerCase()))) &&
    (!from || a.at >= from) && (!to || a.at <= to));
}

export function getDemoAudit(q: URLSearchParams, nowMs: number, seed: number) {
  const all = entries(q, nowMs, seed);
  const offset = Number(q.get("before") ?? 0) || 0;
  return { items: all.slice(offset, offset + 50), next: offset + 50 < all.length ? String(offset + 50) : null, total: offset ? null : all.length };
}

export function getDemoAuditExport(q: URLSearchParams, format: "csv" | "ndjson", nowMs: number, seed: number): string {
  const rows = entries(q, nowMs, seed);
  return format === "csv" ? CSV_BOM + AUDIT_CSV_HEADER + rows.map(auditCsvLine).join("") : rows.map(auditJsonLine).join("");
}
