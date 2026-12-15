// Response shapes for every endpoint a dashboard widget polls. useWidgetQuery
// validates against these, so a backend shape change shows "Unexpected data"
// on that one card instead of a TypeError. The live contract spec
// (tests/e2e/contract.spec.ts) checks them against a real server.
import { z } from "@shared/zod";

const num = z.number();
const numOrNull = z.number().nullable();
const strOrNull = z.string().nullable();

/**
 * "This host can't provide it" (server/services/unavailable.ts): a 200 answer
 * that QueryState renders calmly instead of an error card. Strict: nothing
 * else may ride along.
 */
export const unavailableSchema = z
  .object({
    available: z.literal(false),
    reason: z.enum(["not-installed", "no-device", "needs-sudoers", "not-supported"]),
    message: z.string(),
  })
  .strict();
export type Unavailable = z.infer<typeof unavailableSchema>;
export const isUnavailable = (d: unknown): d is Unavailable =>
  typeof d === "object" && d !== null && (d as { available?: unknown }).available === false;
const orUnavailable = <S extends z.ZodTypeAny>(s: S) => z.union([s, unavailableSchema]);

const processSchema = z.object({
  pid: num,
  name: z.string(),
  cpuUsage: num,
  memUsage: num,
});

export const systemInfoSchema = z.object({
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
  processes: z.array(processSchema).optional(),
});

export const historySchema = z.array(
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

export const cpuFreqSchema = z.array(z.object({ core: z.string(), freq: z.string() }));

export const filesystemsSchema = z.array(
  z.object({
    device: z.string().optional(),
    mount: z.string(),
    type: z.string().optional(),
    size: num,
    used: num,
    avail: num,
    pcent: num,
  }),
);

export const mountsSchema = z.array(
  z.object({ device: z.string(), mountpoint: z.string(), fstype: z.string(), options: z.string() }),
);

export const ramSchema = z.object({ total: num, used: num, free: num, usage: num });

export const swapSchema = z.object({ total: num, used: num, free: num });

export const nvmeSchema = orUnavailable(
  z.object({
    temperature: strOrNull,
    power_on_hours: strOrNull,
    wear_leveling_count: strOrNull,
    media_errors: strOrNull,
  }),
);

export const thermalZonesSchema = orUnavailable(
  z.array(
    z.object({ zone: z.string(), label: z.string(), temp: z.string() }),
  ),
);

export const powerStatusSchema = orUnavailable(
  z.object({
    voltage: numOrNull,
    current: numOrNull,
    status: z.string(),
  }),
);

export const ipConfigSchema = z.object({
  interfaces: z.array(
    z.object({
      ifname: z.string(),
      addr: z.array(z.string()),
      ipv6: z.array(z.string()),
      mac: z.string().optional(),
    }),
  ),
});

export const listeningPortsSchema = z.object({
  listening: z.array(
    z.object({ proto: z.string(), port: num, ip: z.string(), desc: z.string().optional() }),
  ),
});

export const firewallStatusSchema = orUnavailable(
  z.object({
    engine: z.string(),
    enabled: z.boolean(),
    note: z.string().optional(),
    rules: z.array(
      z.object({
        to: z.string().optional(),
        port: z.string().optional(),
        proto: z.string().optional(),
        action: z.string(),
        from: z.string().optional(),
        comment: z.string().optional(),
      }),
    ),
  }),
);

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

export const errorSchema = z.object({ message: z.string() });

export const healthSchema = z.object({ ok: z.boolean(), ts: z.number(), db: z.unknown(), schema: z.unknown() });

export const loginRequestSchema = z.object({ password: z.string().min(1) });
export const loginResponseSchema = z.object({ message: z.string(), authenticated: z.literal(true), userId: z.number() });
export const logoutResponseSchema = z.object({ message: z.string() });
export const changePasswordRequestSchema = z.object({ currentPassword: z.string(), newPassword: z.string().min(8) });
export const firebaseLoginRequestSchema = z.object({ idToken: z.string().min(1) });
export const meResponseSchema = z.object({
  authenticated: z.boolean(),
  userId: z.number().optional(),
  email: z.string().optional(),
  authMethod: z.string().optional(),
  transport: z.object({ secureCookie: z.boolean(), insecureHttp: z.boolean() }).optional(),
  maintenance: z.object({ dbMigrationsPending: z.boolean() }).optional(),
  defaultPassword: z.boolean().optional(),
  historyHours: z.number().optional(),
  rollupDays: z.number().optional(),
  firebase: z.unknown().optional(),
});

const hostSummarySchema = z.object({
  id: z.string(),
  label: z.string(),
  local: z.boolean(),
  status: z.enum(["online", "offline", "auth-error", "version-mismatch"]),
  version: strOrNull,
  lastSeen: strOrNull,
  history: z.enum(["unknown", "ok", "unsupported"]).optional(),
  capabilities: z.unknown().optional(),
  platform: z.unknown().optional(),
  fixture: z.boolean().optional(),
});
export const hostsResponseSchema = z.array(hostSummarySchema);

const overviewSampleSchema = z.object({
  at: z.union([z.number(), z.string()]), cpu: numOrNull, memory: numOrNull, temperature: numOrNull,
  diskUsage: z.unknown(), rxKBs: numOrNull, txKBs: numOrNull,
});
const overviewHostSchema = hostSummarySchema.extend({
  sample: overviewSampleSchema.nullable(),
  cpuSparkline: z.array(z.number()),
  quietUntil: strOrNull,
  alerts: z.array(z.unknown()),
  servicesSummary: z.unknown(),
});
export const overviewResponseSchema = z.object({
  generatedAt: z.string(),
  historyHours: z.number(),
  rollupDays: z.number(),
  hosts: z.array(overviewHostSchema),
});

export const alertViewSchema = z.object({
  id: z.string(), message: z.string(), timestamp: z.string(), type: z.string(),
  hostId: z.string().optional(), suppressed: z.boolean().optional(), resolvedAt: strOrNull.optional(),
});
export const alertsResponseSchema = z.array(alertViewSchema);

export const inventoryResponseSchema = z.object({ retentionDays: z.number(), hosts: z.array(z.unknown()) });

export const alertPolicySchema = z.looseObject({
  temperatureThreshold: z.number().optional(),
  diskThreshold: z.number().optional(),
});
export const quietWindowSchema = z.looseObject({
  id: z.union([z.number(), z.string()]),
  hostId: z.string().nullable().optional(),
  until: z.string().optional(),
});
export const quietWindowCreateRequestSchema = z.object({
  hostId: z.string().optional(),
  durationMinutes: z.number().int().min(5).max(10080),
});

const notificationChannelSchema = z.looseObject({
  id: z.number(), type: z.enum(["webhook", "ntfy", "kuma"]), name: z.string(),
  url: z.string(), hasSecret: z.boolean(),
});
export const channelsResponseSchema = z.object({ channels: z.array(notificationChannelSchema) });
export const channelResponseSchema = z.object({ channel: notificationChannelSchema });
export const channelCreateRequestSchema = z.looseObject({
  type: z.enum(["webhook", "ntfy", "kuma"]), name: z.string().min(1),
  url: z.string().url(), secret: z.string().optional(),
});
const deliverySchema = z.looseObject({ id: z.number().optional(), channelId: z.number().optional(), status: z.string().optional() });
export const deliveriesResponseSchema = z.object({ deliveries: z.array(deliverySchema) });
export const testDeliveryResponseSchema = z.looseObject({ delivery: z.unknown().optional(), ok: z.boolean().optional() });

const cronJobSchema = z.looseObject({
  schedule: z.string(), command: z.string(),
});
export const cronJobsResponseSchema = z.array(cronJobSchema);
export const cronRunRequestSchema = z.object({ command: z.string().min(1) });
export const cronRunResponseSchema = z.looseObject({ message: z.string(), exitCode: z.number().nullable().optional() });

/** An exposed but unpublished port has no public port and no ip: both keys are absent. */
const dockerPortSchema = z.object({ private: z.number(), public: z.number().nullish(), ip: strOrNull.optional(), type: z.string() });
const dockerContainerSchema = z.looseObject({
  id: z.string(), name: z.string(), image: z.string(), status: z.string(), state: z.string(),
  ports: z.array(dockerPortSchema), createdAt: z.number(), labels: z.record(z.string(), z.string()),
});
export const dockerContainersResponseSchema = z.object({ containers: z.array(dockerContainerSchema), warning: z.string().optional() });
export const dockerActionResponseSchema = z.looseObject({ message: z.string().optional(), ok: z.boolean().optional() });

const pm2ProcessSchema = z.looseObject({
  name: z.string(), pid: z.number().nullable(), status: z.string(),
  cpu: z.number(), memory: z.number(), uptime: z.number().nullable(),
});
export const pm2ProcessesResponseSchema = orUnavailable(z.array(pm2ProcessSchema));
export const pm2ActionResponseSchema = z.looseObject({ message: z.string().optional(), ok: z.boolean().optional() });

const hostLogEntrySchema = z.looseObject({
  id: z.string(), label: z.string(), path: z.string(), name: z.string(), source: z.enum(["home", "nginx", "pm2", "project"]),
  readable: z.boolean().optional(), size: z.number().optional(), mtime: z.string().optional(),
});
export const hostLogsResponseSchema = z.array(hostLogEntrySchema);
export const hostLogContentResponseSchema = z.looseObject({
  id: z.string(), lines: z.array(z.string()), truncated: z.boolean().optional(),
});

export const agentInfoResponseSchema = z.looseObject({
  version: z.string(), protocolVersion: z.number(),
  platform: z.unknown().optional(),
  capabilities: z.looseObject({ read: z.boolean(), sample: z.boolean(), actions: z.boolean(), logs: z.boolean(), services: z.boolean() }),
  fixture: z.boolean().optional(),
});
export const agentSampleResponseSchema = z.looseObject({ bootId: z.string().optional() });
export const agentLogSourcesResponseSchema = z.looseObject({ sources: z.array(z.unknown()) });
export const agentLogTailResponseSchema = z.looseObject({ lines: z.array(z.string()), truncated: z.boolean().optional() });

export const rebootCheckResponseSchema = z.object({
  ok: z.boolean(), rebootRequired: z.boolean(),
  available: z.boolean().optional(), message: z.string().optional(), error: z.string().optional(),
});

export const servicesResponseSchema = z.object({
  available: z.boolean(),
  systemd: strOrNull.optional(),
  services: z.array(z.unknown()),
  failedOnly: z.array(z.unknown()).optional(),
  warnings: z.array(z.string()).optional(),
});

export const updateStatusSchema = z.looseObject({ state: z.enum(["idle", "running", "succeeded", "failed"]), log: z.string().optional() });
export const updateStartResponseSchema = z.looseObject({ message: z.string(), state: z.string().optional() });

export const diagnosticBundleRequestSchema = z.object({
  hostId: z.string().optional(),
  hours: z.number().int().min(1).max(720).optional(),
  includeLogs: z.boolean().optional(),
  lines: z.number().int().min(1).max(50).optional(),
});

/** GET /api/hosts/:id/<rest> proxies an allowlisted agent GET; the forwarded
 * path's own registry entry owns the response schema. */
export const hostProxyResponseSchema = z.unknown();
