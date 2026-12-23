// Shared types for the synthetic demo fleet (pure TypeScript, no Node/DOM deps).

export type DemoHostId = "local" | "pi-media" | "vps-edge" | "nas";
export type DemoFixtureHostId = "pi-media" | "vps-edge" | "nas";
/** Synthetic scale host (?hosts=N, S6): "demo-05", "demo-06", … */
type DemoScaleHostId = `demo-${number}`;
/** Any id the demo fleet can list: a standard host or a scale host. */
export type AnyDemoHostId = DemoHostId | DemoScaleHostId;

export const DEMO_HOST_IDS: readonly DemoHostId[] = ["local", "pi-media", "vps-edge", "nas"] as const;
export const DEMO_FIXTURE_HOST_IDS: readonly DemoFixtureHostId[] = ["pi-media", "vps-edge", "nas"] as const;

export function normalizeDemoHostId(id: string): DemoHostId | null {
  if (id === "local" || id === "hub") return "local";
  if (id === "pi-media" || id === "vps-edge" || id === "nas") return id;
  return null;
}

export function isDemoFixtureHostId(id: string): id is DemoFixtureHostId {
  return id === "pi-media" || id === "vps-edge" || id === "nas";
}

export type DemoUnavailable = {
  available: false;
  reason: "not-installed" | "no-device" | "needs-sudoers" | "not-supported";
  message: string;
};

export type DemoHistoryRange = "15m" | "1h" | "6h" | "24h" | "3d" | "7d" | "30d" | "90d";

export type DemoHistoryRow = {
  id: number;
  timestamp: string;
  cpuUsage: number | null;
  memoryUsage: number | null;
  temperature: number | null;
  diskReadSpeed: number | null;
  diskWriteSpeed: number | null;
  networkRx: number | null;
  networkTx: number | null;
};

export type DemoHostSummary = {
  id: AnyDemoHostId;
  label: string;
  local: boolean;
  status: "online" | "offline" | "auth-error" | "version-mismatch";
  version: string | null;
  lastSeen: string | null;
  history: "ok" | "unsupported" | "unknown";
  logs: boolean;
  services: boolean;
  fixture?: boolean;
  protocolVersion: number | null;
  capabilities: { sample: boolean; logs: boolean; services: boolean; paths: boolean };
  platform: { os: string | null; kernel: string | null; architecture: string | null };
};

export type DemoAlert = {
  id: number;
  hostId: AnyDemoHostId;
  hostLabel: string;
  type: string;
  severity: "warning" | "critical";
  message: string;
  startedAt: string;
  resolvedAt: string | null;
  suppressed: boolean;
};

export type DemoServiceRow = {
  unit: string;
  user: boolean;
  label: string | null;
  description: string | null;
  load: string | null;
  active: string | null;
  sub: string | null;
  unitFileState: string | null;
  type: string | null;
  result: string | null;
  mainPid: number | null;
  restarts: number | null;
  memory: number | null;
  since: string | null;
  health: "ok" | "warn" | "fail" | "unknown";
  listed: boolean;
};

export type DemoServicesResponse = {
  available: boolean;
  systemd: string | null;
  services: DemoServiceRow[];
  failedOnly: DemoServiceRow[];
  warnings: string[];
};

export type DemoAgentLogSource = {
  id: string;
  label: string;
  kind: "file" | "journal" | "docker";
  readable: boolean;
  hint?: string;
  size?: number;
  mtime?: string;
  state?: string;
  image?: string;
};

export type DemoAgentLogTail = {
  id: string;
  label: string;
  lines: string[];
  truncated: boolean;
  redacted: number;
  redactedLines: number[];
};

export type DemoHostLogEntry = {
  id: string;
  name: string;
  label: string;
  path: string;
  size: number;
  mtime: string;
  source: "home" | "nginx" | "pm2" | "project" | "journal" | "docker";
  gz?: boolean;
};

export type DemoLogSearch = { matches: { line: number; text: string }[]; more: boolean; scanned: number; stopped: null };

export type DemoRawCounters = {
  sampledAt: string;
  bootId: string;
  hostname: string;
  cpu: { total: number; idle: number };
  disk: { readSectors: number; writeSectors: number };
  net: { rxBytes: number; txBytes: number };
  memory: { totalMb: number; usedMb: number; percentage: number };
  temperature: number | null;
  diskUsage: number | null;
  services?: {
    unit: string;
    user: boolean;
    listed: boolean;
    health: "ok" | "warn" | "fail" | "unknown";
    state: string | null;
    since: string | null;
  }[];
};
