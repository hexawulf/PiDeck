// Who did what (4.1). audit() writes the log line and a row for the audit page.
// ────────────────────────────────────────────────────────────────────
//  audit() ─► log line, always, at once
//          └► queue ─► audit_events (in the background: a database that is
//                      down or slow never holds up or fails the action)
//  Failed sign-ins come from the internet: ten rows per window, then one row
//  that says how many were left out. The window is a minute and doubles, up to
//  an hour, while it keeps overflowing. The log still has every line.
//  A row holds ids, names and numbers: no secret, request body, URL or log text.
import { auditDays } from "../config";
import { redactLine } from "./agent-logs/redact";
import { pgAuditStore, type AuditStore, type NewAuditRow } from "./audit-store";
import { errorText, sanitizeLogValue } from "./log-sanitize";

export type AuditActor = { user?: string | number | undefined; email?: string | undefined; ip: string };
export type AuditEvent = {
  /** "docker", "cron", "auth"… */
  area: string;
  action?: string;
  /** What it was done to; in the line as key=value. */
  fields?: Record<string, string | number | boolean>;
  /** Missing = ok, and not in the line. */
  result?: string;
  level?: "log" | "warn";
  /** The complete line, where it isn't the usual `[audit] <area> action=…`. */
  line?: string;
  /** For the row, when `fields` hold more than belongs there. */
  target?: string;
  /** Someone who isn't signed in: only some rows a minute. */
  anonymous?: boolean;
};

const MAX_QUEUE = 500;
const BATCH = 100;
const FAILED_ROWS = 10;
const WINDOW_MS = 60_000;
const MAX_WINDOW_MS = 60 * 60_000;
const PRUNE_EVERY_MS = 60 * 60_000;
const DAY_MS = 86_400_000;

const clean = (v: unknown, max: number) => redactLine(sanitizeLogValue(v, max)).text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, "[URL]").trim();

function lineOf(e: AuditEvent, who: AuditActor): string {
  const value = (v: unknown) => sanitizeLogValue(v, 200);
  return [
    `[audit] ${e.area}`,
    e.action !== undefined && `action=${e.action}`,
    ...Object.entries(e.fields ?? {}).map(([k, v]) => `${k}=${value(v)}`),
    e.result !== undefined && `result=${value(e.result)}`,
    `user=${value(who.user ?? "?")} ip=${sanitizeLogValue(who.ip, 64)}`,
  ].filter(Boolean).join(" ");
}

function rowOf(e: AuditEvent, who: AuditActor, at: Date): NewAuditRow {
  const fields = Object.entries(e.fields ?? {});
  const target = e.target ?? (fields.length === 1 ? String(fields[0][1]) : fields.map(([k, v]) => `${k}=${String(v)}`).join(" "));
  return {
    at,
    actor: who.email ? sanitizeLogValue(who.email, 120) : who.user === undefined ? null : `user ${sanitizeLogValue(who.user, 60)}`,
    action: e.action === undefined ? e.area : `${e.area}.${e.action}`,
    target: clean(target, 200) || null,
    result: clean(e.result ?? "ok", 60),
    address: sanitizeLogValue(who.ip, 64) || null,
  };
}

type Options = {
  store?: AuditStore | null;
  now?: () => number;
  keepDays?: () => number;
  logger?: Pick<Console, "log" | "warn">;
};

export function createAudit({ store = null, now = Date.now, keepDays = auditDays, logger }: Options = {}) {
  const queue: NewAuditRow[] = [];
  let storing: Promise<void> | null = null;
  let lost = 0;
  let lastWarning = -Infinity;
  let lastPrune = -Infinity;

  function notStored(count: number, why: string) {
    lost += count;
    if (now() - lastWarning < WINDOW_MS) return;
    lastWarning = now();
    (logger ?? console).warn(`[audit-log] ${lost} ${lost === 1 ? "entry" : "entries"} not stored, only in this log: ${why}`);
    lost = 0;
  }

  async function drain(to: AuditStore) {
    while (queue.length > 0) {
      const rows = queue.splice(0, BATCH);
      try {
        await to.add(rows);
      } catch (err) {
        notStored(rows.length, errorText(err));
        continue;
      }
      if (now() - lastPrune < PRUNE_EVERY_MS) continue;
      lastPrune = now();
      try {
        await to.prune(new Date(now() - keepDays() * DAY_MS));
      } catch (err) {
        (logger ?? console).warn(`[audit-log] old entries not removed, next try in an hour: ${errorText(err)}`);
      }
    }
  }

  function add(row: NewAuditRow) {
    if (!store) return;
    if (queue.length >= MAX_QUEUE) return notStored(1, "too many are waiting for the database");
    queue.push(row);
    storing ??= drain(store).finally(() => (storing = null));
  }

  // Rows of failed sign-ins in the current window, and how many were left out.
  let window = { from: -Infinity, ms: WINDOW_MS, rows: 0, leftOut: 0 };
  function closeWindow() {
    if (window.leftOut > 0) {
      add({ at: new Date(now()), actor: null, action: "auth.sign-in", target: `${window.leftOut} more failed sign-ins`, result: "left-out", address: null });
    }
    window = { from: now(), ms: window.leftOut > 0 ? Math.min(window.ms * 2, MAX_WINDOW_MS) : WINDOW_MS, rows: 0, leftOut: 0 };
  }
  function hasRoom(): boolean {
    if (now() - window.from >= window.ms) closeWindow();
    if (window.rows < FAILED_ROWS) return ++window.rows > 0;
    if (++window.leftOut === 1) setTimeout(closeWindow, window.from + window.ms - now()).unref();
    return false;
  }

  function audit(event: AuditEvent, who: AuditActor): void {
    (logger ?? console)[event.level ?? "log"](event.line ?? lineOf(event, who));
    try {
      if (!event.anonymous || hasRoom()) add(rowOf(event, who, new Date(now())));
    } catch (err) {
      notStored(1, errorText(err)); // never the action's problem
    }
  }
  /** Resolves when everything so far is stored or given up (tests). */
  audit.settled = async () => {
    while (storing) await storing;
  };
  return audit;
}

export const audit = createAudit({ store: process.env.NODE_ENV === "test" ? null : pgAuditStore });
