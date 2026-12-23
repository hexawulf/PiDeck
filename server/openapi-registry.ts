// server/openapi-registry.ts — the ONE route registry. Every registered hub
// and agent route declares its method, path, permission (DATA ONLY in this
// phase — no auth behaviour change), and request/response Zod schemas.
//
// Consumers:
//   scripts/generate-openapi.ts  → docs/openapi.json at build time (z.toJSONSchema)
//   server/openapi-validate.ts   → E2E-only validation of every real JSON response
//   tests/unit/api-docs.test.ts  → completeness guard (replaces the old prose guard)
import { z } from "zod";
import {
  agentInfoResponseSchema,
  agentLogSourcesResponseSchema,
  agentLogTailResponseSchema,
  agentSampleResponseSchema,
  alertPolicySchema,
  legacyAlertsResponseSchema,
  alertHistoryResponseSchema,
  alertsResponseSchema,
  auditResponseSchema,
  channelsResponseSchema,
  channelResponseSchema,
  cronJobsResponseSchema,
  cronRunResponseSchema,
  cpuFreqSchema,
  deliveriesResponseSchema,
  dockerActionResponseSchema,
  dockerContainersResponseSchema,
  errorSchema,
  filesystemsSchema,
  firewallStatusSchema,
  healthSchema,
  historySchema,
  hostLogContentResponseSchema,
  hostLogFollowResponseSchema,
  hostLogSearchResponseSchema,
  hostLogsResponseSchema,
  hostProxyResponseSchema,
  hostsResponseSchema,
  inventoryResponseSchema,
  ipConfigSchema,
  listeningPortsSchema,
  loginResponseSchema,
  logoutResponseSchema,
  meResponseSchema,
  mountsSchema,
  nvmeSchema,
  overviewResponseSchema,
  pm2ActionResponseSchema,
  pm2ProcessesResponseSchema,
  powerStatusSchema,
  quietWindowSchema,
  ramSchema,
  rebootCheckResponseSchema,
  servicesResponseSchema,
  swapSchema,
  systemInfoSchema,
  testDeliveryResponseSchema,
  thermalZonesSchema,
  updateStartResponseSchema,
  updateStatusSchema,
} from "@shared/api-schemas";
import {
  channelCreateRequestSchema,
  changePasswordRequestSchema,
  cronRunRequestSchema,
  diagnosticBundleRequestSchema,
  firebaseLoginRequestSchema,
  loginRequestSchema,
  quietWindowCreateRequestSchema,
} from "@shared/request-schemas";

type HttpMethod = "get" | "post" | "put" | "delete";

/** permission is data for the F1 roles work; nothing reads it for authz yet. */
type Permission = "public" | "session" | "session+rate-limited" | "agent-bearer";

export type RouteSpec = {
  method: HttpMethod;
  /** Express path pattern, e.g. "/api/notifications/channels/:id". */
  path: string;
  permission: Permission;
  summary: string;
  /** JSON body for POST/PUT/PATCH (validated E2E-only). */
  requestSchema?: z.ZodType;
  /** 2xx JSON response schema. */
  responseSchema: z.ZodType;
  /** Success status when it is not 200. */
  status?: 201 | 202 | 204;
  /** Success body type when it is not JSON. */
  contentType?: "text/plain" | "text/event-stream" | "text/csv" | "application/x-ndjson";
  /** Query parameters (documented; not body-validated). */
  query?: Record<string, string>;
  /** True for the hub→agent proxy: the forwarded agent path owns the schema. */
  proxy?: boolean;
};

const get = (path: string, responseSchema: z.ZodType, summary: string, extra?: Partial<RouteSpec>): RouteSpec => ({
  method: "get", path, permission: "session", summary, responseSchema, ...extra,
});
const post = (path: string, responseSchema: z.ZodType, summary: string, requestSchema?: z.ZodType, extra?: Partial<RouteSpec>): RouteSpec => ({
  method: "post", path, permission: "session", summary, responseSchema, ...extra, ...(requestSchema ? { requestSchema } : {}),
});

export const ROUTE_REGISTRY: readonly RouteSpec[] = [
  // health & auth (public)
  { method: "get", path: "/healthz", permission: "public", summary: "Process liveness probe (204, no body)", responseSchema: z.undefined(), status: 204 },
  get("/api/health", healthSchema, "Database reachability and schema-migration readiness", { permission: "public" }),
  post("/api/auth/login", loginResponseSchema, "Password sign-in; sets the HttpOnly SameSite=Strict session cookie", loginRequestSchema, { permission: "public" }),
  post("/api/auth/firebase-login", loginResponseSchema, "Exchange a verified Firebase ID token for a session (allowlisted emails)", firebaseLoginRequestSchema, { permission: "public" }),
  post("/api/auth/logout", logoutResponseSchema, "Destroy the current session", undefined, { permission: "public" }),
  get("/api/auth/me", meResponseSchema, "Auth status, transport flags, maintenance state, retention and public Firebase config", { permission: "public" }),
  post("/api/auth/change-password", logoutResponseSchema, "Change admin password, regenerate caller session, revoke others", changePasswordRequestSchema, { permission: "session+rate-limited" }),

  // fleet overview / history / alerts / inventory / proxy
  get("/api/hosts", hostsResponseSchema, "Configured hosts with status, version, platform, capabilities"),
  get("/api/overview", overviewResponseSchema, "Fleet samples, sparklines, open alerts, service summaries"),
  get("/api/history", historySchema, "Per-host history", { query: { host: "host id (default local)", range: "15m|1h|6h|24h|3d|7d|30d|90d" } }),
  get("/api/system/history", historySchema, "Local hub raw history alias (2.4 shape)"),
  get("/api/alerts", alertsResponseSchema, "Open and recently resolved alerts", { query: { host: "all|<id>" } }),
  get("/api/alerts/history", alertHistoryResponseSchema, "Alerts of the last PIDECK_ALERT_DAYS, newest first, page by page", { query: { host: "<id>", type: "temperature|disk|offline|service", severity: "warning|critical", from: "ISO time: open at or after it", to: "ISO time: started at or before it", before: "next of the last page", limit: "1..200" } }),
  get("/api/alerts/history.csv", hostLogContentResponseSchema, "The same as CSV, up to 100,000 alerts", { contentType: "text/csv", query: { host: "<id>", type: "temperature|disk|offline|service", severity: "warning|critical", from: "ISO time", to: "ISO time" } }),
  get("/api/audit", auditResponseSchema, "Who did what in the last PIDECK_AUDIT_DAYS, newest first, page by page. No route changes or deletes an entry", { query: { area: "auth|docker|pm2|cron|system-update|local-log|remote-log|diagnostic-bundle|notification-channel|alert-policy|quiet-window", result: "ok|failed", q: "part of actor, target or address", from: "ISO time", to: "ISO time", before: "next of the last page", limit: "1..200" } }),
  get("/api/audit.csv", hostLogContentResponseSchema, "The same as CSV, up to 500,000 entries", { contentType: "text/csv", query: { area: "auth|docker|pm2|cron|system-update|local-log|remote-log|diagnostic-bundle|notification-channel|alert-policy|quiet-window", result: "ok|failed", q: "part of actor, target or address", from: "ISO time", to: "ISO time" } }),
  get("/api/audit.ndjson", hostLogContentResponseSchema, "The same as one JSON object per line", { contentType: "application/x-ndjson", query: { area: "auth|docker|pm2|cron|system-update|local-log|remote-log|diagnostic-bundle|notification-channel|alert-policy|quiet-window", result: "ok|failed", q: "part of actor, target or address", from: "ISO time", to: "ISO time" } }),
  get("/api/system/alerts", legacyAlertsResponseSchema, "Local hub open alerts alias (2.4 shape)"),
  get("/api/stream", z.string(), "Live values as server-sent events: ready, update {t: topic, s: status, b: body}, same {t}, ping", { contentType: "text/event-stream", query: { host: "host id (default local)", topics: "comma-separated topics: API paths without /api/ (shared/live-topics.ts)", speed: "live|relaxed|slow" } }),
  get("/api/inventory", inventoryResponseSchema, "Latest and previous fleet inventory snapshots"),
  { method: "get", path: "/api/hosts/:id/{*rest}", permission: "session", summary: "Read-only hub proxy to an allowlisted remote agent GET path", responseSchema: hostProxyResponseSchema, proxy: true },

  // alert policies, quiet windows, notifications
  get("/api/alert-policies", alertPolicySchema, "Temperature/disk alert thresholds and hysteresis"),
  { method: "put", path: "/api/alert-policies", permission: "session", summary: "Update alert policy thresholds", requestSchema: alertPolicySchema, responseSchema: alertPolicySchema },
  get("/api/quiet-windows", z.array(quietWindowSchema), "Active fleet-wide and per-host quiet windows"),
  post("/api/quiet-windows", quietWindowSchema, "Create a bounded quiet window", quietWindowCreateRequestSchema, { status: 201 }),
  { method: "delete", path: "/api/quiet-windows/:id", permission: "session", summary: "End a quiet window now", responseSchema: z.object({ ok: z.literal(true) }) },
  get("/api/notifications/channels", channelsResponseSchema, "Notification channels (secrets masked as hasSecret)"),
  post("/api/notifications/channels", channelResponseSchema, "Create a webhook/ntfy/Kuma channel (SSRF-validated)", channelCreateRequestSchema, { status: 201 }),
  { method: "put", path: "/api/notifications/channels/:id", permission: "session", summary: "Update a notification channel", requestSchema: channelCreateRequestSchema.partial(), responseSchema: channelResponseSchema },
  { method: "delete", path: "/api/notifications/channels/:id", permission: "session", summary: "Delete a channel and cascade its delivery log", responseSchema: z.object({ ok: z.literal(true) }) },
  post("/api/notifications/channels/:id/test", testDeliveryResponseSchema, "Send an immediate test delivery through the SSRF guard"),
  get("/api/notifications/deliveries", deliveriesResponseSchema, "Recent notification deliveries", { query: { channelId: "optional channel filter" } }),

  // diagnostics
  post("/api/diagnostics/bundle", z.unknown(), "Redacted diagnostic JSON attachment (Content-Disposition download)", diagnosticBundleRequestSchema),

  // local host metrics
  get("/api/system/info", systemInfoSchema, "Current CPU, memory, temperature, network, disk I/O, OS metadata, top processes"),
  get("/api/reboot-check", rebootCheckResponseSchema, "Whether /var/run/reboot-required is present"),
  get("/api/services", servicesResponseSchema, "Read-only systemd unit status for PIDECK_SERVICES and failed units"),
  get("/api/metrics/filesystems", filesystemsSchema, "Physical filesystem usage (excludes pseudo-filesystems)"),
  get("/api/metrics/mounts", mountsSchema, "Active mount points"),
  get("/api/metrics/ram", ramSchema, "Memory totals and utilization from /proc/meminfo"),
  get("/api/metrics/swap", swapSchema, "Swap totals and usage"),
  get("/api/metrics/top-processes", z.array(z.looseObject({ pid: z.number(), name: z.string(), cpuUsage: z.number(), memUsage: z.number() })), "Top processes by live /proc/<pid>/stat CPU delta"),
  get("/api/metrics/cpu-freq", cpuFreqSchema, "Per-core CPU frequency"),
  get("/api/metrics/thermal-zones", thermalZonesSchema, "Thermal zone sensors (or unavailable)"),
  get("/api/metrics/power-status", powerStatusSchema, "vcgencmd throttling/voltage status (or unavailable)"),
  get("/api/metrics/nvme", nvmeSchema, "NVMe SMART health via smartctl (or unavailable)"),
  get("/api/metrics/ip-config", ipConfigSchema, "Network interface IPv4/IPv6 configuration"),
  get("/api/metrics/listening-ports", listeningPortsSchema, "Listening TCP/UDP sockets"),
  get("/api/metrics/firewall-status", firewallStatusSchema, "UFW firewall status (or unavailable)"),

  // logs
  get("/api/hostlogs", hostLogsResponseSchema, "Readable local log files"),
  get("/api/hostlogs/:id", hostLogContentResponseSchema, "Redacted tail of one local log", { contentType: "text/plain", query: { tail: "10..5000", grep: "literal or /regex/" } }),
  get("/api/hostlogs/:id/follow", hostLogFollowResponseSchema, "What was written to the log since the last answer; its last lines without a cursor", { query: { after: "cursor of the last answer", tail: "10..5000", grep: "literal or /regex/" } }),
  get("/api/hostlogs/:id/download", hostLogContentResponseSchema, "The whole redacted log, .gz unpacked (two whole-file reads at once, then 429)", { contentType: "text/plain" }),
  get("/api/hostlogs/:id/search", hostLogSearchResponseSchema, "Search the whole redacted log: line numbers, up to 1,000 matches (two whole-file reads at once, then 429)", { query: { q: "literal or /regex/" } }),

  // hub-only management actions
  get("/api/docker/containers", dockerContainersResponseSchema, "Docker containers via the read-only Engine API"),
  post("/api/docker/containers/:id/start", dockerActionResponseSchema, "Start a container"),
  post("/api/docker/containers/:id/stop", dockerActionResponseSchema, "Stop a container"),
  post("/api/docker/containers/:id/restart", dockerActionResponseSchema, "Restart a container"),
  get("/api/pm2/processes", pm2ProcessesResponseSchema, "PM2 processes (or unavailable)"),
  post("/api/pm2/processes/:name/restart", pm2ActionResponseSchema, "Restart a named PM2 process"),
  post("/api/pm2/processes/:name/stop", pm2ActionResponseSchema, "Stop a named PM2 process"),
  get("/api/cron/jobs", cronJobsResponseSchema, "Current user's crontab entries"),
  post("/api/cron/run", cronRunResponseSchema, "Run one exact command currently in the crontab", cronRunRequestSchema),
  get("/api/system/update", updateStatusSchema, "Status of an in-progress OS update job"),
  post("/api/system/update", updateStartResponseSchema, "Start an apt update/upgrade job (409 when disabled)", undefined, { status: 202 }),

  // remote agent API (PIDECK_MODE=agent, read-only, bearer token)
  get("/api/agent/info", agentInfoResponseSchema, "Agent version, protocol, capabilities", { permission: "agent-bearer" }),
  get("/api/agent/sample", agentSampleResponseSchema, "Raw kernel counters for the hub sampler", { permission: "agent-bearer" }),
  get("/api/agent/logs", agentLogSourcesResponseSchema, "Remote log sources (PIDECK_AGENT_LOGS=on)", { permission: "agent-bearer" }),
  get("/api/agent/logs/:id", agentLogTailResponseSchema, "Redacted tail of one remote log source", { permission: "agent-bearer", query: { lines: "1..2000", filter: "literal or /regex/" } }),
];

/** Compile an Express path pattern to a RegExp (":id" → [^/]+, "{*rest}" → .*). */
function patternOf(path: string): RegExp {
  const src = path
    .split("/")
    .map((seg) => {
      if (seg.startsWith("{*")) return "(.*)";
      if (seg.startsWith(":")) return "[^/]+";
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${src}$`);
}

/** Look up a route spec by method + concrete request path (patterns allowed). */
export function findRoute(method: string, path: string): RouteSpec | undefined {
  const m = method.toLowerCase() as HttpMethod;
  const normalized = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return ROUTE_REGISTRY.find((r) => r.method === m && patternOf(r.path).test(normalized));
}

/** Error responses (4xx/5xx JSON) must at least carry a message. */
export const ERROR_RESPONSE_SCHEMA = errorSchema;

