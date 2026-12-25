// The audit log's vocabulary and CSV: the same in the hub, the page and /demo.
import { csvLine } from "./csv";

export type AuditItem = { id: number; at: string; actor: string | null; action: string; target: string | null; result: string; address: string | null };

/** Every other result means that it didn't work, or not yet known. */
export const AUDIT_OK_RESULTS = ["ok", "running", "exit:0", "sent"] as const;
export const AUDIT_AREAS = ["auth", "docker", "pm2", "cron", "system-update", "local-log", "remote-log", "diagnostic-bundle", "notification-channel", "alert-policy", "quiet-window"] as const;

export const AUDIT_CSV_HEADER = csvLine(["time", "actor", "action", "target", "result", "address"]);
export const auditCsvLine = (a: AuditItem): string => csvLine([a.at, a.actor, a.action, a.target, a.result, a.address]);
export const auditJsonLine = ({ id: _id, ...a }: AuditItem): string => `${JSON.stringify(a)}\n`;
