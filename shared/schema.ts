import { pgTable, text, serial, integer, timestamp, index, uniqueIndex, jsonb, boolean } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "@shared/zod";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  password_hash: text("password_hash").notNull(), // Renamed from password to password_hash
  last_password_change: timestamp("last_password_change").defaultNow(),
  failed_login_attempts: integer("failed_login_attempts").default(0),
  account_locked_until: timestamp("account_locked_until"), // Nullable
  // No separate username index: the unique constraint indexes it.
  // migrations/0000 (baseline) still creates idx_users_username because prod
  // has it (old hand-written migration); migrations/0001 drops it.
});

// Unused (auth sessions live in connect-pg-simple's user_sessions, which is
// deliberately *not* declared here and never touched by migrations). Kept
// declared, FK included, so the baseline matches existing databases.
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  expiresAt: timestamp("expires_at").notNull(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password_hash: true,
});

export const loginSchema = z.object({
  password: z.string().min(1, "Password is required"),
});


export type DockerContainerPort = {
  private: number;
  public?: number;
  ip?: string;
  type: string;
};

export type DockerContainer = {
  id: string;
  name: string;
  image: string;
  status: string;
  state: string;
  ports: DockerContainerPort[];
  createdAt: number;
  labels: Record<string, string>;
};

export type DockerContainersResponse = {
  containers: DockerContainer[];
  warning?: string;
};

export type PM2Process = {
  id: number;
  name: string;
  status: string;
  cpu: string;
  memory: string;
  uptime: string;
};

export type CronJob = {
  schedule: string;
  command: string;
  description: string;
  lastRun?: string;
  status: string;
};

// New data types for additional metrics
export type DiskIO = {
  readSpeed: number; // KB/s
  writeSpeed: number; // KB/s
  utilization: number; // Percentage
};

export const diskIOSchema = z.object({
  readSpeed: z.number().int().nonnegative().max(100000),
  writeSpeed: z.number().int().nonnegative().max(100000),
  utilization: z.number().int().min(0).max(100),
});

export type NetworkBandwidth = {
  rx: number; // KB/s
  tx: number; // KB/s
};

export const networkBandwidthSchema = z.object({
  rx: z.number().int().nonnegative().max(1000000),
  tx: z.number().int().nonnegative().max(1000000),
});

export type ProcessInfo = {
  pid: number;
  name: string;
  cpuUsage: number; // Percentage
  memUsage: number; // Percentage
};

// Historical data table: one row per host per minute (the hub's sampler).
// TIMEZONE: `timestamp` is `timestamp without time zone` holding UTC wall
// time, while prod's database TimeZone is Asia/Taipei. Always write it from
// JS as a UTC ISO string and compute cutoffs in JS (or `now() AT TIME ZONE
// 'UTC'`); never compare it with now()/localtimestamp. No DEFAULT (dropped in
// migrations/0002): a default of now() would store Taipei local time.
export const historicalMetrics = pgTable("historical_metrics", {
  id: serial("id").primaryKey(),
  timestamp: timestamp("timestamp", { mode: 'string' }).notNull(),
  cpuUsage: integer("cpu_usage"),
  memoryUsage: integer("memory_usage"), // Percentage
  temperature: integer("temperature"),
  diskReadSpeed: integer("disk_read_speed"), // KB/s
  diskWriteSpeed: integer("disk_write_speed"), // KB/s
  networkRx: integer("network_rx"), // KB/s
  networkTx: integer("network_tx"), // KB/s
  /** "local" = the hub itself, else a PIDECK_HOSTS id. */
  hostId: text("host_id").notNull().default("local"),
}, (t) => [
  // Range reads and the prune, per host.
  index("historical_metrics_host_ts_idx").on(t.hostId, t.timestamp.desc()),
]);

// Hourly rollups for 7d / 30d / 90d history (kept PIDECK_ROLLUP_DAYS, default 90).
// `hour` is timestamptz (UTC hour boundary, written explicitly from UTC/JS).
export const historicalRollups = pgTable("historical_rollups", {
  id: serial("id").primaryKey(),
  hostId: text("host_id").notNull(),
  hour: timestamp("hour", { withTimezone: true, mode: "date" }).notNull(),
  samples: integer("samples").notNull(),
  cpuAvg: integer("cpu_avg"),
  cpuMax: integer("cpu_max"),
  memoryAvg: integer("memory_avg"),
  memoryMax: integer("memory_max"),
  temperatureAvg: integer("temperature_avg"),
  temperatureMax: integer("temperature_max"),
  diskReadAvg: integer("disk_read_avg"),
  diskReadMax: integer("disk_read_max"),
  diskWriteAvg: integer("disk_write_avg"),
  diskWriteMax: integer("disk_write_max"),
  networkRxAvg: integer("network_rx_avg"),
  networkRxMax: integer("network_rx_max"),
  networkTxAvg: integer("network_tx_avg"),
  networkTxMax: integer("network_tx_max"),
}, (t) => [
  uniqueIndex("historical_rollups_host_hour_uniq").on(t.hostId, t.hour),
]);

export type HistoricalRollup = typeof historicalRollups.$inferSelect;

// Alerts per host (temperature, offline). One open alert per (host, type) at
// most, enforced by a partial unique index. timestamptz (absolute instants);
// always written explicitly from JS, never by a database default.
export const alerts = pgTable("alerts", {
  id: serial("id").primaryKey(),
  hostId: text("host_id").notNull(),
  type: text("type").notNull(), // "temperature" | "offline"
  severity: text("severity").notNull(), // "warning" | "critical"
  message: text("message").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
  /** What became of its "opened" message (4.1), see NOTIFICATION_RESULTS; null = not known (older alerts). */
  notification: text("notification"),
}, (t) => [
  index("alerts_started_at_idx").on(t.startedAt.desc().nullsFirst(), t.id.desc().nullsFirst()), // history, newest first
  uniqueIndex("alerts_one_open_per_host_type").on(t.hostId, t.type).where(sql`${t.resolvedAt} IS NULL`),
  index("alerts_resolved_at_idx").on(t.resolvedAt),
]);

export const alertPolicies = pgTable("alert_policies", {
  id: integer("id").primaryKey(),
  temperatureThreshold: integer("temperature_threshold").notNull(),
  temperatureResolveAt: integer("temperature_resolve_at").notNull(),
  temperatureOpenSamples: integer("temperature_open_samples").notNull(),
  diskThreshold: integer("disk_threshold").notNull(),
  diskResolveAt: integer("disk_resolve_at").notNull(),
  diskOpenSamples: integer("disk_open_samples").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
});

export const quietWindows = pgTable("quiet_windows", {
  id: serial("id").primaryKey(),
  hostId: text("host_id"), // null = fleet-wide
  startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (t) => [index("quiet_windows_host_end_idx").on(t.hostId, t.endsAt)]);

export type InventoryCapabilities = { sample: boolean; logs: boolean; services: boolean; paths: boolean };
export type InventoryService = { unit: string; user: boolean; listed: boolean };
export const fleetInventorySnapshots = pgTable("fleet_inventory_snapshots", {
  id: serial("id").primaryKey(),
  hostId: text("host_id").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true, mode: "date" }).notNull(),
  fingerprint: text("fingerprint").notNull(),
  os: text("os"),
  kernel: text("kernel"),
  architecture: text("architecture"),
  version: text("version"),
  protocolVersion: integer("protocol_version"),
  capabilities: jsonb("capabilities").$type<InventoryCapabilities>().notNull(),
  services: jsonb("services").$type<InventoryService[] | null>(),
  dockerCount: integer("docker_count"),
  pm2Count: integer("pm2_count"),
}, (t) => [index("fleet_inventory_host_captured_idx").on(t.hostId, t.capturedAt.desc())]);

export const notificationChannels = pgTable("notification_channels", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type").notNull(), // "webhook" | "ntfy" | "kuma" (no migration: free text)
  url: text("url").notNull(),
  secret: text("secret"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
});

export const notificationDeliveries = pgTable("notification_deliveries", {
  id: serial("id").primaryKey(),
  channelId: integer("channel_id").notNull().references(() => notificationChannels.id, { onDelete: "cascade" }),
  alertId: integer("alert_id"),
  event: text("event").notNull(), // "opened" | "resolved" | "test"
  hostId: text("host_id").notNull(),
  alertType: text("alert_type").notNull(),
  status: text("status").notNull(), // "sent" | "failed" | "suppressed" | "rate_limited"
  httpStatus: integer("http_status"),
  attempts: integer("attempts").notNull().default(1),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (t) => [
  index("notification_deliveries_channel_created_idx").on(t.channelId, t.createdAt.desc()),
  index("notification_deliveries_dedupe_idx").on(t.channelId, t.alertId, t.event),
]);

/** kuma (3.2): an Uptime Kuma push monitor that mirrors the fleet's open-alert state every sampler tick. */
export const notificationChannelTypeSchema = z.enum(["webhook", "ntfy", "kuma"]);
export type NotificationChannelType = z.infer<typeof notificationChannelTypeSchema>;

const notificationUrlSchema = z.string().trim().min(8).max(512).refine((raw) => {
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}, { message: "Must be a valid http(s) URL without embedded credentials" });

export const notificationChannelCreateSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(64),
  type: notificationChannelTypeSchema,
  url: notificationUrlSchema,
  secret: z.string().max(256).optional().nullable(),
  enabled: z.boolean().optional().default(true),
}).strict();

export const notificationChannelUpdateSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  type: notificationChannelTypeSchema.optional(),
  url: notificationUrlSchema.optional(),
  secret: z.string().max(256).optional().nullable(),
  enabled: z.boolean().optional(),
}).strict();

export type NotificationChannelRow = typeof notificationChannels.$inferSelect;
export type NotificationDeliveryRow = typeof notificationDeliveries.$inferSelect;

export type NotificationChannelView = {
  id: number;
  name: string;
  type: NotificationChannelType;
  url: string;
  hasSecret: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type NotificationDeliveryView = {
  id: number;
  channelId: number;
  channelName?: string;
  alertId: number | null;
  event: "opened" | "resolved" | "test" | "state";
  hostId: string;
  alertType: string;
  status: "sent" | "failed" | "suppressed" | "rate_limited";
  httpStatus: number | null;
  attempts: number;
  error: string | null;
  createdAt: string;
};

export const alertPolicySchema = z.object({
  temperatureThreshold: z.number().int().min(30).max(100),
  temperatureResolveAt: z.number().int().min(20).max(99),
  temperatureOpenSamples: z.number().int().min(1).max(10),
  diskThreshold: z.number().int().min(50).max(99),
  diskResolveAt: z.number().int().min(0).max(98),
  diskOpenSamples: z.number().int().min(1).max(10),
}).superRefine((v, ctx) => {
  if (v.temperatureResolveAt >= v.temperatureThreshold) ctx.addIssue({ code: "custom", path: ["temperatureResolveAt"], message: "Must be below temperature threshold" });
  if (v.diskResolveAt >= v.diskThreshold) ctx.addIssue({ code: "custom", path: ["diskResolveAt"], message: "Must be below disk threshold" });
});

export const quietWindowCreateSchema = z.object({
  hostId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).optional(),
  durationMinutes: z.number().int().min(5).max(7 * 24 * 60),
}).strict();

export type AlertPolicy = z.infer<typeof alertPolicySchema>;
export type QuietWindow = typeof quietWindows.$inferSelect;

/** sent to every channel, to some, to none; not sent: over the limit, in a quiet window, no channel. */
export const NOTIFICATION_RESULTS = ["sent", "partial", "failed", "rate_limited", "suppressed", "none"] as const;
export type NotificationResult = (typeof NOTIFICATION_RESULTS)[number];

/** Who did what (4.1, server/services/audit.ts). Only added to; pruned after PIDECK_AUDIT_DAYS. */
export const auditEvents = pgTable("audit_events", {
  id: serial("id").primaryKey(),
  at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  actor: text("actor"), // null = not signed in
  action: text("action").notNull(), // "docker.restart"
  target: text("target"),
  result: text("result").notNull(),
  address: text("address"),
}, (t) => [index("audit_events_at_idx").on(t.at.desc().nullsFirst(), t.id.desc().nullsFirst())]);
export type AuditEventRow = typeof auditEvents.$inferSelect;

export type AlertRow = typeof alerts.$inferSelect;

export type HistoricalMetric = typeof historicalMetrics.$inferSelect;
export type InsertHistoricalMetric = typeof historicalMetrics.$inferInsert;

export type SystemInfoExtended = {
  hostname: string;
  os: string;
  kernel: string;
  architecture: string;
  uptime: string;
  cpu: number;
  memory: {
    used: number;
    total: number;
    percentage: number;
  };
  temperature: number | null; // null = no sensor on this host
  network: {
    ip: string;
    status: string;
  };
  diskIO?: DiskIO;
  networkBandwidth?: NetworkBandwidth;
  processes?: ProcessInfo[];
};

export interface SystemInfo extends Omit<SystemInfoExtended, 'diskIO' | 'networkBandwidth'> {
  diskIO: DiskIO;
  networkBandwidth: NetworkBandwidth;
}

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
