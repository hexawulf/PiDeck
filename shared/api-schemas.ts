// Response shapes for every endpoint a dashboard widget polls. useWidgetQuery
// validates against these, so a backend shape change shows "Unexpected data"
// on that one card instead of a TypeError. The live contract spec
// (tests/e2e/contract.spec.ts) checks them against a real server.
import { z } from "zod/mini";
// Type-only: the classic namespace is erased at build time and never bundled.
// Exported schemas are cast to the classic ZodType (see asClassic below) so
// server/openapi-contract.ts and the OpenAPI generator keep working with
// classic z unchanged; at runtime each export IS the mini schema.
import type { z as zc } from "zod";

/**
 * Type-only bridge from a zod/mini schema to the classic `z.ZodType` interface.
 * No runtime cost: the cast is erased. openapi-contract.ts (`Schema extends
 * z.ZodType`) and z.toJSONSchema() then accept these unchanged, and the client
 * can keep using z.infer on them via a type-only classic import.
 */
const asClassic = <S extends z.ZodMiniType>(
  s: S,
): zc.ZodType<z.output<S>, z.input<S>> => s as unknown as zc.ZodType<z.output<S>, z.input<S>>;

const num = z.number();
const numOrNull = z.nullable(z.number());
const strOrNull = z.nullable(z.string());

/**
 * "This host can't provide it" (server/services/unavailable.ts): a 200 answer
 * that QueryState renders calmly instead of an error card. Strict: nothing
 * else may ride along.
 */
const _unavailableSchema = z.strictObject({
    available: z.literal(false),
    reason: z.enum(["not-installed", "no-device", "needs-sudoers", "not-supported"]),
    message: z.string(),
  });
export const unavailableSchema = asClassic(_unavailableSchema);
export type Unavailable = z.infer<typeof _unavailableSchema>;
export const isUnavailable = (d: unknown): d is Unavailable =>
  typeof d === "object" && d !== null && (d as { available?: unknown }).available === false;
const orUnavailable = <S extends z.ZodMiniType>(s: S) => z.union([s, _unavailableSchema]);

const processSchema = z.object({
  pid: num,
  name: z.string(),
  cpuUsage: num,
  memUsage: num,
});

const _systemInfoSchema = z.object({
  hostname: z.string(),
  os: z.string(),
  kernel: z.string(),
  architecture: z.string(),
  uptime: z.string(),
  cpu: num,
  memory: z.object({ used: num, total: num, percentage: num }),
  temperature: numOrNull, // null = no sensor on this host
  network: z.object({ ip: z.string(), status: z.string() }),
  diskIO: z.object({ readSpeed: num, writeSpeed: num, utilization: num }),
  networkBandwidth: z.object({ rx: num, tx: num }),
  processes: z.optional(z.array(processSchema)),
});
export const systemInfoSchema = asClassic(_systemInfoSchema);

const _historySchema = z.array(
  z.object({
    timestamp: z.string(),
    cpuUsage: numOrNull,
    memoryUsage: numOrNull,
    temperature: numOrNull,
    diskReadSpeed: numOrNull,
    diskWriteSpeed: numOrNull,
    networkRx: numOrNull,
    networkTx: numOrNull,
  }),
);
export const historySchema = asClassic(_historySchema);

const _cpuFreqSchema = z.array(z.object({ core: z.string(), freq: z.string() }));
export const cpuFreqSchema = asClassic(_cpuFreqSchema);

const _filesystemsSchema = z.array(
  z.object({
    device: z.optional(z.string()),
    mount: z.string(),
    type: z.optional(z.string()),
    size: num,
    used: num,
    avail: num,
    pcent: num,
  }),
);
export const filesystemsSchema = asClassic(_filesystemsSchema);

const _mountsSchema = z.array(
  z.object({ device: z.string(), mountpoint: z.string(), fstype: z.string(), options: z.string() }),
);
export const mountsSchema = asClassic(_mountsSchema);

const _ramSchema = z.object({ total: num, used: num, free: num, usage: num });
export const ramSchema = asClassic(_ramSchema);

const _swapSchema = z.object({ total: num, used: num, free: num });
export const swapSchema = asClassic(_swapSchema);

const _nvmeSchema = orUnavailable(
  z.object({
    temperature: strOrNull,
    power_on_hours: strOrNull,
    wear_leveling_count: strOrNull,
    media_errors: strOrNull,
  }),
);
export const nvmeSchema = asClassic(_nvmeSchema);

const _thermalZonesSchema = orUnavailable(
  z.array(
    z.object({ zone: z.string(), label: z.string(), temp: z.string() }),
  ),
);
export const thermalZonesSchema = asClassic(_thermalZonesSchema);

const _powerStatusSchema = orUnavailable(
  z.object({
    voltage: numOrNull,
    current: numOrNull,
    status: z.string(),
  }),
);
export const powerStatusSchema = asClassic(_powerStatusSchema);

const _ipConfigSchema = z.object({
  interfaces: z.array(
    z.object({
      ifname: z.string(),
      addr: z.array(z.string()),
      ipv6: z.array(z.string()),
      mac: z.optional(z.string()),
    }),
  ),
});
export const ipConfigSchema = asClassic(_ipConfigSchema);

const _listeningPortsSchema = z.object({
  listening: z.array(
    z.object({ proto: z.string(), port: num, ip: z.string(), desc: z.optional(z.string()) }),
  ),
});
export const listeningPortsSchema = asClassic(_listeningPortsSchema);

const _firewallStatusSchema = orUnavailable(
  z.object({
    engine: z.string(),
    enabled: z.boolean(),
    note: z.optional(z.string()),
    rules: z.array(
      z.object({
        to: z.optional(z.string()),
        port: z.optional(z.string()),
        proto: z.optional(z.string()),
        action: z.string(),
        from: z.optional(z.string()),
        comment: z.optional(z.string()),
      }),
    ),
  }),
);
export const firewallStatusSchema = asClassic(_firewallStatusSchema);

/** url → schema, for the contract spec. */
export const ENDPOINT_SCHEMAS = {
  "/api/system/info": systemInfoSchema,
  "/api/system/history": historySchema,
  "/api/metrics/cpu-freq": cpuFreqSchema,
  "/api/metrics/filesystems": filesystemsSchema,
  "/api/metrics/mounts": mountsSchema,
  "/api/metrics/ram": ramSchema,
  "/api/metrics/swap": swapSchema,
  "/api/metrics/nvme": nvmeSchema,
  "/api/metrics/thermal-zones": thermalZonesSchema,
  "/api/metrics/power-status": powerStatusSchema,
  "/api/metrics/ip-config": ipConfigSchema,
  "/api/metrics/listening-ports": listeningPortsSchema,
  "/api/metrics/firewall-status": firewallStatusSchema,
} as const;

/**
 * Endpoints that depend on hardware or tools a host may lack (NVMe + sudo
 * smartctl, /sys/class/thermal). The contract spec accepts a 5xx
 * from these; any 2xx must still match the schema.
 */
export const HARDWARE_OPTIONAL = new Set<string>([
  "/api/metrics/nvme",
  "/api/metrics/thermal-zones",
]);

// ── API registry schemas (server/openapi-registry.ts, docs/openapi.json) ────
// Shapes for the non-widget routes. z.object() allows extra keys, so these pin
// the contract fields without rejecting additive ones; the E2E-only hook
// (server/openapi-validate.ts) checks every real 2xx JSON response against them.

const _errorSchema = z.object({ message: z.string() });
export const errorSchema = asClassic(_errorSchema);

const _healthSchema = z.object({ ok: z.boolean(), ts: z.number(), db: z.boolean(), schema: z.boolean() });
export const healthSchema = asClassic(_healthSchema);

const _loginResponseSchema = z.object({ message: z.string(), authenticated: z.literal(true), userId: z.number() });
export const loginResponseSchema = asClassic(_loginResponseSchema);
const _logoutResponseSchema = z.object({ message: z.string() });
export const logoutResponseSchema = asClassic(_logoutResponseSchema);
const _meResponseSchema = z.object({
  authenticated: z.boolean(),
  userId: z.optional(z.number()),
  email: z.optional(z.string()),
  authMethod: z.optional(z.string()),
  transport: z.optional(z.object({ secureCookie: z.boolean(), insecureHttp: z.boolean() })),
  maintenance: z.optional(z.object({ dbMigrationsPending: z.boolean() })),
  defaultPassword: z.optional(z.boolean()),
  historyHours: z.optional(z.number()),
  rollupDays: z.optional(z.number()),
  firebase: z.optional(z.unknown()),
});
export const meResponseSchema = asClassic(_meResponseSchema);

const hostSummarySchema = z.object({
  id: z.string(), label: z.string(), local: z.boolean(),
  status: z.enum(["online", "offline", "auth-error", "version-mismatch"]),
  version: strOrNull, lastSeen: strOrNull,
  history: z.enum(["unknown", "ok", "unsupported"]), logs: z.boolean(), services: z.boolean(),
  fixture: z.optional(z.boolean()), workstation: z.optional(z.boolean()), protocolVersion: numOrNull,
  capabilities: z.object({ sample: z.boolean(), logs: z.boolean(), services: z.boolean(), paths: z.boolean() }),
  platform: z.object({ os: strOrNull, kernel: strOrNull, architecture: strOrNull }),
});
const _hostsResponseSchema = z.array(hostSummarySchema);
export const hostsResponseSchema = asClassic(_hostsResponseSchema);

const alertViewSchema = z.object({
  id: num, hostId: z.string(), hostLabel: z.string(), type: z.string(), severity: z.string(), message: z.string(),
  startedAt: z.string(), resolvedAt: strOrNull, suppressed: z.boolean(),
});

const overviewSampleSchema = z.object({
  at: z.union([z.number(), z.string()]), cpu: numOrNull, memory: numOrNull, temperature: numOrNull,
  diskUsage: numOrNull, rxKBs: numOrNull, txKBs: numOrNull,
});
const overviewHostSchema = z.extend(hostSummarySchema, {
  sample: z.nullable(overviewSampleSchema),
  cpuSparkline: z.array(z.number()),
  quietUntil: strOrNull,
  alerts: z.array(alertViewSchema),
  servicesSummary: z.nullable(z.object({ listed: num, ok: num, failed: z.array(z.string()), down: z.array(z.string()) })),
});
const _overviewResponseSchema = z.object({
  generatedAt: z.string(),
  historyHours: z.number(),
  rollupDays: z.number(),
  hosts: z.array(overviewHostSchema),
});
export const overviewResponseSchema = asClassic(_overviewResponseSchema);

const _alertsResponseSchema = z.array(alertViewSchema);
export const alertsResponseSchema = asClassic(_alertsResponseSchema);
/** notification: what became of the message; null for alerts from before 4.1. total and hosts come with the first page only. */
const alertHistoryItemSchema = z.object({
  id: num, hostId: z.string(), hostLabel: z.string(), type: z.string(), severity: z.string(), message: z.string(),
  startedAt: z.string(), resolvedAt: strOrNull, notification: strOrNull,
});
const _alertHistoryResponseSchema = z.object({
  items: z.array(alertHistoryItemSchema), next: strOrNull, total: numOrNull,
  hosts: z.nullable(z.array(z.object({ id: z.string(), label: z.string() }))),
});
export const alertHistoryResponseSchema = asClassic(_alertHistoryResponseSchema);
/** GET /api/audit. actor and address are null for the row that counts left-out sign-ins. */
const _auditResponseSchema = z.object({
  items: z.array(z.object({ id: num, at: z.string(), actor: strOrNull, action: z.string(), target: strOrNull, result: z.string(), address: strOrNull })),
  next: strOrNull, total: numOrNull,
});
export const auditResponseSchema = asClassic(_auditResponseSchema);
/** GET /api/system/alerts keeps the 2.4 shape. */
const _legacyAlertsResponseSchema = z.array(
  z.object({ id: z.string(), message: z.string(), timestamp: z.string(), type: z.string() }),
);
export const legacyAlertsResponseSchema = asClassic(_legacyAlertsResponseSchema);

const inventorySnapshotSchema = z.object({
  id: z.optional(num), hostId: z.string(), capturedAt: z.string(), fingerprint: z.string(),
  os: strOrNull, kernel: strOrNull, architecture: strOrNull, version: strOrNull, protocolVersion: numOrNull,
  capabilities: z.object({ sample: z.boolean(), logs: z.boolean(), services: z.boolean(), paths: z.boolean() }),
  services: z.nullable(z.array(z.object({ unit: z.string(), user: z.boolean(), listed: z.boolean() }))),
  dockerCount: numOrNull, pm2Count: numOrNull,
});
const _inventoryResponseSchema = z.object({
  retentionDays: num,
  hosts: z.array(z.object({ hostId: z.string(), current: z.nullable(inventorySnapshotSchema), previousAt: strOrNull, changedFields: z.array(z.string()) })),
});
export const inventoryResponseSchema = asClassic(_inventoryResponseSchema);

const _alertPolicySchema = z.object({
  temperatureThreshold: num, temperatureResolveAt: num, temperatureOpenSamples: num,
  diskThreshold: num, diskResolveAt: num, diskOpenSamples: num,
});
export const alertPolicySchema = asClassic(_alertPolicySchema);
/** hostId null = fleet-wide. */
const _quietWindowSchema = z.object({ id: num, hostId: strOrNull, startsAt: z.string(), endsAt: z.string() });
export const quietWindowSchema = asClassic(_quietWindowSchema);

const notificationChannelSchema = z.object({
  id: num, type: z.enum(["webhook", "ntfy", "kuma"]), name: z.string(), url: z.string(), hasSecret: z.boolean(),
  enabled: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
});
const _channelsResponseSchema = z.object({ channels: z.array(notificationChannelSchema) });
export const channelsResponseSchema = asClassic(_channelsResponseSchema);
const _channelResponseSchema = z.object({ channel: notificationChannelSchema });
export const channelResponseSchema = asClassic(_channelResponseSchema);
const deliverySchema = z.object({
  id: num, channelId: num, channelName: z.optional(z.string()), alertId: numOrNull,
  event: z.enum(["opened", "resolved", "test", "state"]), hostId: z.string(), alertType: z.string(),
  status: z.enum(["sent", "failed", "suppressed", "rate_limited"]), httpStatus: numOrNull, attempts: num,
  error: strOrNull, createdAt: z.string(),
});
const _deliveriesResponseSchema = z.object({ deliveries: z.array(deliverySchema) });
export const deliveriesResponseSchema = asClassic(_deliveriesResponseSchema);
const _testDeliveryResponseSchema = z.object({ ok: z.boolean(), delivery: deliverySchema });
export const testDeliveryResponseSchema = asClassic(_testDeliveryResponseSchema);

const cronJobSchema = z.object({
  schedule: z.string(), command: z.string(), description: z.string(), lastRun: z.optional(z.string()), status: z.string(),
});
const _cronJobsResponseSchema = z.array(cronJobSchema);
export const cronJobsResponseSchema = asClassic(_cronJobsResponseSchema);
const _cronRunResponseSchema = z.object({
  message: z.string(), state: z.enum(["finished", "running"]), exitCode: z.optional(numOrNull), log: strOrNull,
});
export const cronRunResponseSchema = asClassic(_cronRunResponseSchema);

/** An exposed but unpublished port has no public port and no ip: both keys are absent. */
const dockerPortSchema = z.object({ private: z.number(), public: z.optional(z.nullable(z.number())), ip: z.optional(strOrNull), type: z.string() });
const dockerContainerSchema = z.looseObject({
  id: z.string(), name: z.string(), image: z.string(), status: z.string(), state: z.string(),
  ports: z.array(dockerPortSchema), createdAt: z.number(), labels: z.record(z.string(), z.string()),
});
const _dockerContainersResponseSchema = z.object({ containers: z.array(dockerContainerSchema), warning: z.optional(z.string()) });
export const dockerContainersResponseSchema = asClassic(_dockerContainersResponseSchema);
const _dockerActionResponseSchema = z.object({ message: z.string() });
export const dockerActionResponseSchema = asClassic(_dockerActionResponseSchema);

/** id is the process id; cpu ("3%"), memory ("81.5MB") and uptime ("2h 5m") are display strings. */
const pm2ProcessSchema = z.object({
  id: num, name: z.string(), status: z.string(), cpu: z.string(), memory: z.string(), uptime: z.string(),
});
const _pm2ProcessesResponseSchema = orUnavailable(z.array(pm2ProcessSchema));
export const pm2ProcessesResponseSchema = asClassic(_pm2ProcessesResponseSchema);
const _pm2ActionResponseSchema = z.object({ message: z.string() });
export const pm2ActionResponseSchema = asClassic(_pm2ActionResponseSchema);

const hostLogEntrySchema = z.object({
  id: z.string(), label: z.string(), path: z.string(), name: z.string(), source: z.enum(["home", "nginx", "pm2", "project", "journal", "docker"]),
  size: num, mtime: z.string(), large: z.optional(z.boolean()), gz: z.optional(z.boolean()),
  /** Why a journald unit or container can't be read. */
  unreadable: z.optional(z.string()),
});
const _hostLogsResponseSchema = z.array(hostLogEntrySchema);
export const hostLogsResponseSchema = asClassic(_hostLogsResponseSchema);
/** text/plain: the redacted lines joined with newlines. */
const _hostLogContentResponseSchema = z.string();
export const hostLogContentResponseSchema = asClassic(_hostLogContentResponseSchema);
/** stopped: the limit that ended the search early; scanned: how many lines were looked at. */
const _hostLogSearchResponseSchema = z.object({
  matches: z.array(z.object({ line: num, text: z.string() })), more: z.boolean(), scanned: num, stopped: z.nullable(z.enum(["size", "time"])),
});
export const hostLogSearchResponseSchema = asClassic(_hostLogSearchResponseSchema);
/** lines are final; pending ones may still turn into key material and are replaced by the next answer. cursor goes back as ?after=. */
const _hostLogFollowResponseSchema = z.object({
  lines: z.array(z.string()), pending: z.array(z.string()), redacted: num, pendingRedacted: num,
  unchanged: z.boolean(), restarted: z.nullable(z.enum(["rotated", "shortened", "behind", "expired"])), truncated: z.boolean(), cursor: z.string(),
});
export const hostLogFollowResponseSchema = asClassic(_hostLogFollowResponseSchema);

const _agentInfoResponseSchema = z.looseObject({
  version: z.string(), protocolVersion: z.number(),
  platform: z.optional(z.unknown()),
  capabilities: z.looseObject({ read: z.boolean(), sample: z.boolean(), actions: z.boolean(), logs: z.boolean(), services: z.boolean() }),
  fixture: z.optional(z.boolean()),
});
export const agentInfoResponseSchema = asClassic(_agentInfoResponseSchema);
const _agentSampleResponseSchema = z.looseObject({
  sampledAt: z.string(), bootId: strOrNull, hostname: z.string(),
  cpu: z.nullable(z.object({ total: num, idle: num })),
  disk: z.nullable(z.object({ readSectors: num, writeSectors: num })),
  net: z.nullable(z.object({ rxBytes: num, txBytes: num })),
  memory: z.nullable(z.object({ totalMb: num, usedMb: num, percentage: num })),
  temperature: numOrNull, diskUsage: numOrNull,
});
export const agentSampleResponseSchema = asClassic(_agentSampleResponseSchema);
const logSourceSchema = z.object({
  id: z.string(), label: z.string(), kind: z.enum(["file", "journal", "docker"]), readable: z.boolean(),
  hint: z.optional(z.string()), size: z.optional(num), mtime: z.optional(z.string()), state: z.optional(z.string()), image: z.optional(z.string()),
});
const _agentLogSourcesResponseSchema = z.object({
  sources: z.array(logSourceSchema),
  docker: z.object({ enabled: z.boolean(), reachable: z.boolean(), hint: z.optional(z.string()) }),
});
export const agentLogSourcesResponseSchema = asClassic(_agentLogSourcesResponseSchema);
const _agentLogTailResponseSchema = z.object({
  id: z.string(), label: z.string(), kind: z.enum(["file", "journal", "docker"]), lines: z.array(z.string()),
  truncated: z.boolean(), redacted: num, redactedLines: z.array(num),
});
export const agentLogTailResponseSchema = asClassic(_agentLogTailResponseSchema);

const _rebootCheckResponseSchema = z.object({
  ok: z.boolean(), rebootRequired: z.boolean(),
  available: z.optional(z.boolean()), message: z.optional(z.string()), error: z.optional(z.string()),
});
export const rebootCheckResponseSchema = asClassic(_rebootCheckResponseSchema);

const serviceSchema = z.object({
  unit: z.string(), user: z.boolean(), label: strOrNull, description: strOrNull, load: strOrNull, active: strOrNull, sub: strOrNull,
  unitFileState: strOrNull, type: strOrNull, result: strOrNull, mainPid: numOrNull, restarts: numOrNull, memory: numOrNull, since: strOrNull,
  health: z.enum(["ok", "warn", "fail", "unknown"]), listed: z.boolean(),
});
const _servicesResponseSchema = z.object({
  available: z.boolean(), systemd: strOrNull, services: z.array(serviceSchema), failedOnly: z.array(serviceSchema), warnings: z.array(z.string()),
});
export const servicesResponseSchema = asClassic(_servicesResponseSchema);

const _updateStatusSchema = z.object({
  state: z.enum(["idle", "running", "succeeded", "failed"]),
  startedAt: z.optional(strOrNull), finishedAt: z.optional(z.string()), exitCode: z.optional(numOrNull),
  log: z.optional(z.string()), tail: z.optional(z.array(z.string())),
});
export const updateStatusSchema = asClassic(_updateStatusSchema);
const _updateStartResponseSchema = z.extend(_updateStatusSchema, { message: z.string() });
export const updateStartResponseSchema = asClassic(_updateStartResponseSchema);


/** GET /api/hosts/:id/<rest> proxies an allowlisted agent GET; the forwarded
 * path's own registry entry owns the response schema. */
const _hostProxyResponseSchema = z.unknown();
export const hostProxyResponseSchema = asClassic(_hostProxyResponseSchema);
