// server/config-schema.ts — the ONE Zod schema for every environment variable
// the server reads, plus the metadata that generates .env.example and
// docs/CONFIG.md (scripts/generate-config-docs.ts; drift-tested by
// tests/unit/config-docs.test.ts).
//
// server/config.ts stays the value source (its pure parsers keep the exact
// defaults / accepted values / fallbacks); this module describes the same
// rules as Zod schemas and cross-checks them at startup, so every invalid
// variable is listed at once. tests/unit/config-docs.test.ts proves the
// schema and the readers accept the same values.
import { z } from "zod";
import { DEMO_FIXTURE_HOST_IDS, isDemoFixtureHostId } from "@shared/demo-fleet";
import { parseHosts, parseHostLogs, HOST_TIMEOUT_MAX_S } from "./config";

export type EnvIssue = { name: string; severity: "error" | "warn"; message: string };

export type EnvVarDoc = {
  /** Exact variable name, or a pattern like PIDECK_HOST_TOKEN_<ID>. */
  name: string;
  /** Pattern for dynamically keyed variables (tokens/timeouts per host id). */
  pattern?: RegExp;
  section: string;
  summary: string;
  details?: string;
  /** Documented default (display only; the reader owns the real default). */
  def?: string;
  /** Placeholder used in the generated .env.example KEY= line (never a real value). */
  placeholder: string;
  /** Uncommented KEY= line in .env.example (installer-managed keys only). */
  exampleLine?: boolean;
  secret?: boolean;
  /** Reader location, shown in docs/CONFIG.md. */
  readAt: string;
  /** Returns an issue message when the raw value is invalid, else null. */
  validate?: (raw: string | undefined, env: NodeJS.ProcessEnv) => string | null;
};

const intRange =
  (key: string, def: number, min: number, max: number) =>
  (raw: string | undefined): string | null => {
    const v = raw?.trim();
    if (!v) return null;
    if (!/^\d+$/.test(v)) return `${key}="${v.slice(0, 20)}" is not a whole number; using ${def}`;
    const n = Number(v);
    if (n < min || n > max) return `${key}=${n} is outside ${min}–${max}; using ${Math.min(Math.max(n, min), max)}`;
    return null;
  };

const bindIssue = (key: string) => (raw: string | undefined): string | null => {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (!/^([0-9.]+|[0-9a-f:]+|localhost)$/i.test(v)) return `${key} must be an IP address (got "${v}")`;
  return null;
};

const portIssue = (key: string) => (raw: string | undefined): string | null => {
  const v = raw?.trim();
  if (!v) return null; // unset/empty → the reader's default
  if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 65535) return `${key} must be 1-65535 (got "${v}")`;
  return null;
};

// ── the variable registry (order = docs order) ──────────────────────────

export const ENV_VARS: EnvVarDoc[] = [
  // ── Server ──
  { name: "NODE_ENV", section: "Server", summary: "production = Secure session cookie, built SPA from dist/. The installer sets it; leave unset for `npm run dev`.", placeholder: "production", readAt: "server/config.ts, server/hub.ts, …" },
  { name: "PORT", section: "Server", summary: "Listen port (the reverse proxy forwards to 127.0.0.1:PORT).", def: "5006", placeholder: "5006", exampleLine: true, readAt: "server/hub.ts", validate: (raw) => portIssue("PORT")(raw) },

  // ── Secrets ──
  { name: "SESSION_SECRET", section: "Secrets", summary: "Long random string (openssl rand -hex 32). Mandatory in production: at least 32 characters, not starting with the placeholder prefix CHANGE_ME. Outside production a missing/placeholder value gets an ephemeral random secret.", placeholder: "CHANGE_ME_SESSION_SECRET_LONG_RANDOM", secret: true, readAt: "server/config.ts:resolveSessionSecret",
    validate: (raw, env) => {
      if (env.NODE_ENV !== "production") return null;
      const s = (raw ?? "").trim();
      if (!s) return "SESSION_SECRET must be set in production.";
      if (/^CHANGE_ME/i.test(s)) return "SESSION_SECRET must not use a placeholder value in production.";
      if (s.length < 32) return "SESSION_SECRET must be at least 32 characters in production.";
      return null;
    } },
  { name: "DATABASE_URL", section: "Secrets", summary: "PostgreSQL: users, sessions, metric history.", placeholder: "postgresql://pideck:CHANGE_ME@localhost:5432/pideck", exampleLine: true, secret: true, readAt: "server/db.ts, server/pg-pool.ts" },
  { name: "PIDECK_DB_POOL_MAX", section: "Secrets", summary: "Maximum clients in the one pool shared by Drizzle, storage and sessions.", def: "10 (1–100)", placeholder: "10", readAt: "server/config.ts:dbPoolMax", validate: intRange("PIDECK_DB_POOL_MAX", 10, 1, 100) },
  { name: "APP_PASSWORD", section: "Secrets", summary: "Optional extra admin password from the environment (always accepted in addition to the database password; cannot be changed from Settings). Recovery only.", placeholder: "", secret: true, readAt: "server/services/env-password.ts" },
  { name: "APP_PASSWORD_FILE", section: "Secrets", summary: "0600 file with an extra admin password, same semantics as APP_PASSWORD.", placeholder: "/home/you/.config/pideck/admin-password", secret: true, readAt: "server/services/env-password.ts" },

  // ── Firebase ──
  { name: "FIREBASE_ENABLED", section: "Firebase (Google sign-in)", summary: "Enable Sign in with Google, restricted to FIREBASE_ALLOWED_EMAILS. Local password login stays as fallback. Accepted: true/1/yes (any case).", def: "off", placeholder: "true", readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_SERVICE_ACCOUNT_PATH", section: "Firebase (Google sign-in)", summary: "Path to the downloaded service-account JSON (chmod 0600).", placeholder: "/home/pideck/.config/pideck/firebase-service-account.json", secret: true, readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_SERVICE_ACCOUNT_JSON", section: "Firebase (Google sign-in)", summary: "The service-account JSON inline (alternative to the path).", placeholder: "", secret: true, readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_ALLOWED_EMAILS", section: "Firebase (Google sign-in)", summary: "Comma-separated allowlist, strictly enforced on the server.", placeholder: "admin@example.com,ops@example.com", readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_CLIENT_API_KEY", section: "Firebase (Google sign-in)", summary: "Public Firebase client parameters (Firebase Console › Project settings).", placeholder: "AIzaSy...", readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_CLIENT_AUTH_DOMAIN", section: "Firebase (Google sign-in)", summary: "Public Firebase client auth domain.", placeholder: "your-project-id.firebaseapp.com", readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_CLIENT_PROJECT_ID", section: "Firebase (Google sign-in)", summary: "Public Firebase client project id.", placeholder: "your-project-id", readAt: "server/services/firebase-auth.ts" },
  { name: "FIREBASE_CLIENT_APP_ID", section: "Firebase (Google sign-in)", summary: "Public Firebase client app id.", placeholder: "1:1234567890:web:...", readAt: "server/services/firebase-auth.ts" },

  // ── Transport / security ──
  { name: "CSP_ENFORCE", section: "Transport & security", summary: "Set false (or CSP_REPORT_ONLY=true) to switch the Content-Security-Policy to Report-Only.", def: "true in production", placeholder: "true", readAt: "server/security.ts" },
  { name: "CSP_REPORT_ONLY", section: "Transport & security", summary: "Report-Only mode for the CSP.", def: "false", placeholder: "false", readAt: "server/security.ts" },
  { name: "PIDECK_INSECURE_HTTP", section: "Transport & security", summary: "Plain-HTTP LAN mode: session cookie without `Secure`, so http://<ip>:PORT can log in. Trusted networks only — the cookie then travels unencrypted. Only the exact value 1 enables it.", def: "off", placeholder: "1", readAt: "server/config.ts:insecureHttp" },
  { name: "PIDECK_BIND", section: "Transport & security", summary: "Hub listen address. Default 0.0.0.0 (needed for --lan-http); behind a reverse proxy on the same host use 127.0.0.1 so the port is off the network. In production without PIDECK_INSECURE_HTTP the default is 127.0.0.1. Must be an IP address or localhost.", placeholder: "127.0.0.1", readAt: "server/config.ts:hubBind", validate: bindIssue("PIDECK_BIND") },
  { name: "TRUST_PROXY", section: "Transport & security", summary: "Express \"trust proxy\": unset = 1 (one reverse proxy, the documented setup). false/0/no/off = no proxy (--lan-http). A number = that many hops; anything else passes through (e.g. loopback).", placeholder: "false", readAt: "server/config.ts:trustProxy" },
  { name: "PIDECK_CLOUDFLARE", section: "Transport & security", summary: "Behind Cloudflare's proxy only: count login attempts per CF-Connecting-IP. Leave unset otherwise (the header is client-controlled without Cloudflare). Only 1 enables it.", def: "off", placeholder: "1", readAt: "server/config.ts:trustCloudflare" },
  { name: "PIDECK_CORS_ORIGIN", section: "Transport & security", summary: "Extra origins allowed to call the API with credentials (comma-separated https?://host[:port], trailing slash allowed). Unset = no CORS headers; the UI is same-origin.", placeholder: "https://pideck.example.org", readAt: "server/config.ts:corsOrigins",
    validate: (raw) => {
      const dropped = (raw || "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter((s) => s && !/^https?:\/\/[^/\s]+$/.test(s));
      return dropped.length ? `PIDECK_CORS_ORIGIN: ignoring invalid entries ${dropped.map((d) => `"${d.slice(0, 40)}"`).join(", ")} (expected https?://host[:port])` : null;
    } },
  { name: "COOKIE_DOMAIN", section: "Transport & security", summary: "Session cookie domain. Unset = host-only cookie (recommended).", placeholder: "example.org", readAt: "server/hub.ts" },
  { name: "SESSION_COOKIE_DOMAIN", section: "Transport & security", summary: "Same as COOKIE_DOMAIN; takes precedence.", placeholder: "example.org", readAt: "server/hub.ts" },

  // ── Logs tab ──
  { name: "PIDECK_LOGS_DIR", section: "Logs tab", summary: "Directory of project logs (*.log) shown under \"Project\".", def: "$HOME/logs", placeholder: "/home/you/logs", readAt: "server/config.ts" },
  { name: "PM2_LOGS_DIR", section: "Logs tab", summary: "pm2 logs directory.", def: "$HOME/.pm2/logs", placeholder: "/home/you/.pm2/logs", readAt: "server/config.ts" },
  { name: "PIDECK_HOST_LOGS", section: "Logs tab", summary: "Extra host log files: comma-separated [id:]Label=/absolute/path. The optional id keeps pins stable; missing files are hidden. The nginx access/error logs and PiDeck's own pm2 logs are always offered.", placeholder: "app_out:My App Output=/var/log/myapp/out.log,app_err:My App Error=/var/log/myapp/error.log", readAt: "server/config.ts:parseHostLogs" },

  // ── Hardware widgets ──
  { name: "PIDECK_NVME_DEVICE", section: "Hardware widgets", summary: "NVMe device for NVMe Health (smartctl). Default: first /dev/nvme0..3 found.", placeholder: "/dev/nvme0", readAt: "server/services/unavailable.ts" },
  { name: "PIDECK_PROC_ROOT", section: "Hardware widgets", summary: "Test/Docker override for the /proc mount (compose.host.yaml mounts the host's /proc read-only).", def: "/proc", placeholder: "/host/proc", readAt: "server/services/proc.ts" },
  { name: "PIDECK_SYS_ROOT", section: "Hardware widgets", summary: "Test/Docker override for the /sys mount.", def: "/sys", placeholder: "/host/sys", readAt: "server/services/proc.ts" },

  // ── Multi-host: hub ──
  { name: "PIDECK_HOSTS", section: "Multi-host (hub)", summary: "The other machines (agents) the hub shows, as id=url pairs. Ids are [a-z0-9-]{1,32} (\"local\" is the hub itself); URLs http(s)://host[:port] with no path, credentials or query. A host without a valid token is skipped with a warning.", placeholder: "node2=http://192.0.2.10:5016", readAt: "server/config.ts:parseHosts" },
  { name: "PIDECK_HOST_TOKEN_<ID>", pattern: /^PIDECK_HOST_TOKEN_[A-Z0-9_]+$/, section: "Multi-host (hub)", summary: "One token per host: PIDECK_HOST_TOKEN_<ID> (id upper-cased, - → _). Printable ASCII, 16–512 chars. Written by scripts/install.sh --add-host; the token itself is never logged.", placeholder: "<the token the agent printed once>", secret: true, readAt: "server/config.ts:parseHosts",
    validate: (raw) => (!raw || !/^[\x21-\x7e]{16,512}$/.test(raw.trim()) ? "must be a printable token of 16–512 chars" : null) },
  { name: "PIDECK_HOST_LABELS", section: "Multi-host (hub)", summary: "Optional names for the host switcher, id=Label pairs (max 64 chars).", placeholder: "node2=node2 (LAN)", readAt: "server/config.ts:parseHosts" },
  { name: "PIDECK_WORKSTATIONS", section: "Multi-host (hub)", summary: "Hosts that are switched off now and then (comma-separated ids from PIDECK_HOSTS). Offline is normal for them: no \"offline\" alert, not counted as a problem, and the Fleet page shows since when they are off.", placeholder: "node2", readAt: "server/config.ts:parseHosts" },
  { name: "PIDECK_HOST_TIMEOUT_<ID>", pattern: /^PIDECK_HOST_TIMEOUT_[A-Z0-9_]+$/, section: "Multi-host (hub)", summary: "Optional: more time (seconds, 1–9; default 5) for a slow host, e.g. a NAS that answers late during a media library scan.", placeholder: "9", readAt: "server/config.ts:parseHosts",
    validate: (raw) => { const v = raw?.trim(); if (!v) return null; const n = Number(v); return !/^\d+$/.test(v) || n < 1 || n > HOST_TIMEOUT_MAX_S ? `must be 1–${HOST_TIMEOUT_MAX_S} seconds` : null; } },

  // ── Multi-host: agent ──
  { name: "PIDECK_MODE", section: "Multi-host (agent)", summary: "agent = the read-only agent (server/agent.ts); anything else is the hub.", placeholder: "agent", readAt: "server/config.ts:isAgentMode" },
  { name: "PIDECK_AGENT_BIND", section: "Multi-host (agent)", summary: "Agent listen address (default 127.0.0.1; the installer uses this machine's LAN address). Allow only the hub in the firewall. Must be an IP address or localhost.", def: "127.0.0.1", placeholder: "192.0.2.10", readAt: "server/config.ts:agentConfig", validate: bindIssue("PIDECK_AGENT_BIND") },
  { name: "PIDECK_AGENT_PORT", section: "Multi-host (agent)", summary: "Agent listen port.", def: "5016", placeholder: "5016", readAt: "server/config.ts:agentConfig", validate: portIssue("PIDECK_AGENT_PORT") },
  { name: "PIDECK_AGENT_TOKEN_SHA256", section: "Multi-host (agent)", summary: "SHA-256 (64 lower-case hex digits) of the agent's token; the token itself is never stored here. The agent refuses to start without a valid value.", placeholder: "<64 hex digits>", secret: true, readAt: "server/config.ts:agentConfig",
    validate: (raw) => { const v = (raw || "").trim().toLowerCase(); return !/^[0-9a-f]{64}$/.test(v) ? "must be the 64-hex-digit SHA-256 of the agent token" : null; } },
  { name: "PIDECK_AGENT_FIXTURE", section: "Multi-host (agent)", summary: "Synthetic fixture agent (tests/demo): requires BOTH PIDECK_MODE=agent AND an explicit host id from the demo fleet. Impossible to enable by accident.", placeholder: "<demo-host-id>", readAt: "server/config.ts:agentFixtureHost",
    validate: (raw, env) => {
      const v = (raw || "").trim();
      if (!v) return null;
      if (env.PIDECK_MODE !== "agent") return "PIDECK_AGENT_FIXTURE is only allowed when PIDECK_MODE=agent";
      if (!isDemoFixtureHostId(v)) return `PIDECK_AGENT_FIXTURE must be one of: ${DEMO_FIXTURE_HOST_IDS.join(", ")} (got "${v.slice(0, 32)}")`;
      return null;
    } },
  { name: "PIDECK_AGENT_LOGS", section: "Multi-host (agent)", summary: "Remote logs: on = the hub's Logs tab shows this agent's logs (read-only, redacted on the agent). Off by default. On the hub itself: on = its Logs tab also shows the hub's own units and containers from the next two settings.", def: "off", placeholder: "on", readAt: "server/services/agent-logs/sources.ts" },
  { name: "PIDECK_AGENT_JOURNAL_UNITS", section: "Multi-host (agent)", summary: "journald units as log sources (user:<unit> for user units), comma-separated. Hub and agents.", placeholder: "pideck-agent", readAt: "server/services/agent-logs/sources.ts" },
  { name: "PIDECK_AGENT_DOCKER_LOGS", section: "Multi-host (agent)", summary: "Every Docker container's logs via the Engine API (two read-only calls only). Hub and agents.", def: "off", placeholder: "on", readAt: "server/services/agent-logs/sources.ts" },
  { name: "PIDECK_AGENT_DOCKER_SOCKET", section: "Multi-host (agent)", summary: "Docker socket path for log reads. Hub and agents.", def: "/var/run/docker.sock", placeholder: "/var/run/docker.sock", readAt: "server/services/agent-logs/sources.ts" },
  { name: "PIDECK_DISK_MOUNT", section: "Multi-host (agent)", summary: "Mount point whose usage the hub samples for this host (overview tile, history). Must be an absolute path without \"..\". On a Synology use /volume1 (/ is DSM's small system partition). Hub or agent.", def: "/", placeholder: "/volume1", readAt: "server/config.ts:diskMount",
    validate: (raw) => {
      const v = raw?.trim();
      if (!v) return null;
      return !v.startsWith("/") || v.split("/").includes("..") || /[\0\n]/.test(v) ? "is not an absolute path; using /" : null;
    } },

  // ── Services (systemd) ──
  { name: "PIDECK_SERVICES", section: "Services (systemd)", summary: "Units shown in the Apps tab and watched for alerts, comma-separated; user:<unit> for the user manager, optional Label=<unit>. Invalid names are skipped with a warning.", placeholder: "nginx,ssh,Database=postgresql@18-main,user:syncthing", readAt: "server/services/systemd.ts" },
  { name: "PIDECK_SERVICES_FAILED", section: "Services (systemd)", summary: "Also list every failed unit (shown, never alerting).", def: "on", placeholder: "off", readAt: "server/services/systemd.ts" },
  { name: "PIDECK_SERVICE_ALERT_MINUTES", section: "Services (systemd)", summary: "Hub: minutes a listed unit may be down before its alert opens.", def: "3 (1–1440)", placeholder: "3", readAt: "server/config.ts:serviceAlertMinutes", validate: intRange("PIDECK_SERVICE_ALERT_MINUTES", 3, 1, 1440) },

  // ── Background work / testing ──
  { name: "PIDECK_SAMPLER", section: "Background & testing", summary: "off = no 60s history/alert sampler for any host (also off when NODE_ENV=test).", def: "on", placeholder: "off", readAt: "server/services/sampler.ts" },
  { name: "PIDECK_HISTORY_HOURS", section: "Background & testing", summary: "Hours of per-host history the hub keeps. Bad values fall back to the default with a warning.", def: "24 (1–168)", placeholder: "24", readAt: "server/config.ts:historyHours", validate: intRange("PIDECK_HISTORY_HOURS", 24, 1, 168) },
  { name: "PIDECK_ALERT_DAYS", section: "Background & testing", summary: "Days a resolved alert stays in the alert history.", def: "365 (1–3650)", placeholder: "365", readAt: "server/config.ts:alertDays", validate: intRange("PIDECK_ALERT_DAYS", 365, 1, 3650) },
  { name: "PIDECK_AUDIT_DAYS", section: "Background & testing", summary: "Days the audit log is kept.", def: "365 (1–3650)", placeholder: "365", readAt: "server/config.ts:auditDays", validate: intRange("PIDECK_AUDIT_DAYS", 365, 1, 3650) },
  { name: "PIDECK_ROLLUP_DAYS", section: "Background & testing", summary: "Days of hourly metric rollups kept per host for the 7d/30d/90d charts.", def: "90 (1–365)", placeholder: "90", readAt: "server/config.ts:rollupDays", validate: intRange("PIDECK_ROLLUP_DAYS", 90, 1, 365) },
  { name: "PIDECK_SESSION_MAX_DAYS", section: "Background & testing", summary: "Days a sign-in lasts at most, however active the tab (the 24-hour idle limit applies too).", def: "30", placeholder: "30", readAt: "server/session-policy.ts" },
  { name: "PIDECK_OFFLINE_ALERT_MINUTES", section: "Background & testing", summary: "Minutes an agent must fail every poll before its \"offline\" alert opens. A wrong token or an agent < 2.5 is never \"offline\".", def: "5 (1–1440)", placeholder: "5", readAt: "server/config.ts:offlineAlertMinutes", validate: intRange("PIDECK_OFFLINE_ALERT_MINUTES", 5, 1, 1440) },
  { name: "PIDECK_NOTIFY_ALLOW_PRIVATE", section: "Background & testing", summary: "Set to 1 to permit self-hosted RFC1918 / IPv6 ULA notification receivers (e.g. a LAN ntfy server or Uptime Kuma at its LAN address). Default: webhook/ntfy/Kuma targets must be HTTPS and resolve to public IPs (DNS-pinned SSRF guard; loopback and link-local/metadata are always blocked).", def: "0", placeholder: "0", readAt: "server/services/notifications/egress.ts" },
  { name: "PIDECK_NOTIFY_ALLOW_LOOPBACK", section: "Background & testing", summary: "Test-only: 1 allows loopback receivers, and only when PIDECK_NOTIFY_ALLOW_PRIVATE=1 is also set. Never enabled in production Dockerfile/compose/.env.example.", def: "0", placeholder: "1", readAt: "server/services/notifications/egress.ts" },
  { name: "PIDECK_DISABLE_SYSTEM_UPDATE", section: "Background & testing", summary: "1 = POST /api/system/update is a 409 no-op (E2E runs set this).", def: "0", placeholder: "1", readAt: "server/routes/system-update.ts" },
  { name: "PIDECK_DOCKER_SOCKET", section: "Background & testing", summary: "Hub Docker socket path (dockerode).", def: "/var/run/docker.sock", placeholder: "/var/run/docker.sock", readAt: "server/routes/docker.ts" },
  { name: "PIDECK_CONTAINER", section: "Background & testing", summary: "1 = running inside a container (host-view hints).", def: "auto", placeholder: "1", readAt: "server/services/host-view.ts" },
  { name: "PIDECK_HOSTNAME", section: "Background & testing", summary: "Override the reported host name (tests).", placeholder: "hub", readAt: "server/services/host-view.ts" },
  { name: "PIDECK_HOST_ETC", section: "Background & testing", summary: "Override the /etc path used for host detection (tests/Docker).", def: "/etc", placeholder: "/host/etc", readAt: "server/services/host-view.ts" },
  { name: "PIDECK_NO_DB_BACKUP", section: "Installer & tests only", summary: "Installer only (shell environment): 1 skips the pg_dump -Fc backup before migrations (= --no-db-backup).", def: "0", placeholder: "1", readAt: "scripts/install.sh" },
  { name: "PIDECK_CHECK_LOGIN_FILE", section: "Installer & tests only", summary: "0600 file with the admin password; makes --check-login test the login without a prompt.", placeholder: "/path/to/password-file", secret: true, readAt: "scripts/install.sh" },
  { name: "PIDECK_TEST_PG_URL", section: "Installer & tests only", summary: "Tests only: admin PostgreSQL URL; runs the *.db.test.ts suites.", placeholder: "postgresql://postgres@127.0.0.1:5432/postgres", secret: true, readAt: "tests (vitest setup)" },
  { name: "HOME", section: "System", summary: "User home; base for the PIDECK_LOGS_DIR / PM2_LOGS_DIR defaults.", def: "os.homedir()", placeholder: "/home/you", readAt: "server/config.ts" },
];

// ── the one Zod schema ───────────────────────────────────────────────────

// Fields are plain optional strings; the object-level check below runs each
// variable's validator with the WHOLE environment in scope (several rules are
// mode-dependent: agent-only vars, SESSION_SECRET in production, …), and adds
// one issue per invalid variable so safeParse reports them all at once.
const fields: Record<string, z.ZodType<string | undefined>> = {};
for (const v of ENV_VARS) if (!v.pattern) fields[v.name] = z.string().optional();

/** One schema for the whole environment. Unknown keys pass through (loose). */
export const envSchema = z
  .looseObject(fields)
  .superRefine((env, ctx) => {
    for (const v of ENV_VARS) {
      if (!v.validate) continue;
      if (v.pattern) {
        // dynamically keyed variables (per-host tokens/timeouts)
        for (const key of Object.keys(env)) {
          if (!v.pattern.test(key)) continue;
          const issue = v.validate(env[key], env);
          if (issue) ctx.addIssue({ code: "custom", message: `${key}: ${issue}`, path: [key], input: env[key] });
        }
      } else {
        const raw = env[v.name];
        if (raw === undefined) continue;
        const issue = v.validate(raw, env);
        if (issue) ctx.addIssue({ code: "custom", message: issue, path: [v.name], input: raw });
      }
    }
    // complex list variables, validated by the real parsers so schema and
    // reader can never drift apart
    const hostWarns: string[] = [];
    parseHosts(env, (m) => hostWarns.push(m));
    for (const m of hostWarns) ctx.addIssue({ code: "custom", message: m, path: ["PIDECK_HOSTS"], input: env.PIDECK_HOSTS });
    const logWarns: string[] = [];
    parseHostLogs(env.PIDECK_HOST_LOGS, undefined, (m) => logWarns.push(m));
    for (const m of logWarns) ctx.addIssue({ code: "custom", message: m, path: ["PIDECK_HOST_LOGS"], input: env.PIDECK_HOST_LOGS });
  });

/** Variables whose invalid value refuses startup (mode-dependent). */
const ERROR_IN_AGENT = new Set(["PIDECK_AGENT_TOKEN_SHA256", "PIDECK_AGENT_PORT", "PIDECK_AGENT_BIND"]);

function severityOf(name: string, env: NodeJS.ProcessEnv): "error" | "warn" {
  const agent = env.PIDECK_MODE === "agent";
  if (name === "SESSION_SECRET") return env.NODE_ENV === "production" ? "error" : "warn";
  if (name === "PIDECK_AGENT_FIXTURE") return "error";
  if (ERROR_IN_AGENT.has(name)) return agent ? "error" : "warn";
  if (name === "PIDECK_BIND") return agent ? "warn" : "error";
  return "warn";
}

/** Validate the whole environment at once: every invalid variable, listed. */
export function validateEnv(env: NodeJS.ProcessEnv = process.env): EnvIssue[] {
  const result = envSchema.safeParse(env);
  if (result.success) return [];
  const issues: EnvIssue[] = [];
  for (const issue of result.error.issues) {
    const name = String(issue.path[0] ?? "environment");
    issues.push({ name, severity: severityOf(name, env), message: issue.message });
  }
  return issues;
}

/** Startup block: every invalid variable at once, fatal ones grouped. */
export function formatStartupEnvIssues(issues: EnvIssue[]): string {
  const lines = issues.map((i) => `  ${i.severity === "error" ? "ERROR" : "warn "} ${i.name}: ${i.message}`);
  return `[config] ${issues.length} invalid environment variable(s):\n${lines.join("\n")}`;
}

// ── generated docs (.env.example, docs/CONFIG.md) ────────────────────────

const HEADER = `# PiDeck configuration (.env, mode 0600, never committed).
#
# scripts/install.sh creates .env from this file when it is missing: every
# KEY= line below is copied commented out (as documentation), then the keys
# the installer manages are appended with real values. Re-runs only append
# keys that are missing; they never change a value you set.
# Generated from server/config-schema.ts by \`npm run generate:config-docs\` —
# do not edit by hand (tests/unit/config-docs.test.ts fails on drift).
# Full reference: docs/CONFIG.md.
`;

/** Render the committed .env.example. Placeholders only, never a real value. */
export function renderEnvExample(): string {
  const out: string[] = [HEADER];
  let section = "";
  for (const v of ENV_VARS) {
    if (v.section !== section) {
      section = v.section;
      out.push("", `# ── ${section} ${"─".repeat(Math.max(3, 66 - section.length))}`);
    }
    const line = `${v.name}=${v.placeholder}`;
    out.push(`# ${v.summary}`);
    if (v.def) out.push(`# Default: ${v.def}.`);
    out.push(v.exampleLine ? line : `# ${line}`);
  }
  return out.join("\n") + "\n";
}

/** Render the committed docs/CONFIG.md reference. */
export function renderConfigMd(): string {
  const out: string[] = [
    "# PiDeck configuration reference",
    "",
    "Generated from `server/config-schema.ts` by `npm run generate:config-docs` —",
    "do not edit by hand (`tests/unit/config-docs.test.ts` fails on drift).",
    "`.env.example` is generated from the same source; placeholders only, never real values.",
    "",
    "At startup the hub validates every variable against the one Zod schema",
    "(`envSchema` in `server/config-schema.ts`) and lists **every invalid variable at",
    "once**; variables marked *startup error* refuse to start (all of them listed together),",
    "the rest fall back to their default with a warning, exactly as before.",
    "",
    "| Variable | Default | Startup error | Secret | Read at | Description |",
    "|---|---|---|---|---|---|",
  ];
  for (const v of ENV_VARS) {
    const err = v.name === "SESSION_SECRET" ? "in production" : ERROR_IN_AGENT.has(v.name) ? "in agent mode" : v.name === "PIDECK_AGENT_FIXTURE" ? "always" : v.name === "PIDECK_BIND" ? "hub mode" : "—";
    const desc = `${v.summary}${v.details ? ` ${v.details}` : ""} Placeholder: \`${v.name}=${v.placeholder}\``;
    out.push(`| \`${v.name}\` | ${v.def ?? "—"} | ${err} | ${v.secret ? "yes" : "no"} | ${v.readAt} | ${desc} |`);
  }
  out.push("", "## Dynamically keyed variables", "",
    "Per-host variables use the host id upper-cased with `-` → `_`:", "",
    "- `PIDECK_HOST_TOKEN_<ID>` — the agent token for that host (secret, 16–512 printable chars).",
    "- `PIDECK_HOST_TIMEOUT_<ID>` — per-host proxy timeout in seconds, 1–9 (default 5).", "");
  return out.join("\n") + "\n";
}

