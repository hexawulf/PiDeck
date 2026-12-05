// Complete 4-host synthetic fleet model for in-browser /demo and Docker fixture agents.
// Pure TypeScript: zero dependencies, zero Node/DOM APIs, never calls Date.now().
import { computeMetricsAt, getDemoHistory, hostAvailabilityAt, piMediaThermalSpike } from "./history";
import { clamp, DEFAULT_DEMO_SEED, formatDemoUptime, round1 } from "./prng";
import type {
  DemoAlert,
  DemoHistoryRange,
  DemoHostId,
  DemoHostSummary,
  DemoRawCounters,
  DemoServiceRow,
  DemoServicesResponse,
  DemoUnavailable,
} from "./types";
import { DEMO_HOST_IDS } from "./types";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

type HostMeta = {
  id: DemoHostId;
  label: string;
  hostname: string;
  os: string;
  kernel: string;
  arch: string;
  ip: string;
  ipv6: string;
  mac: string;
  ifname: string;
  uptimeBaseSec: number;
  ramTotalMb: number;
  swapTotalMb: number;
  cores: number;
  baseFreqMhz: number;
  hasNvme: boolean;
  hasThermal: boolean;
  hasPiPower: boolean;
  hasSystemd: boolean;
  hasFirewall: boolean;
  hasPm2: boolean;
  diskMount: string;
  diskSizeGb: number;
  version: string;
};

const HOST_META: Record<DemoHostId, HostMeta> = {
  local: {
    id: "local",
    label: "hub",
    hostname: "hub",
    os: "Ubuntu 24.04.2 LTS",
    kernel: "6.8.0-1018-raspi",
    arch: "aarch64",
    ip: "192.0.2.10",
    ipv6: "2001:db8:1::10",
    mac: "d8:3a:dd:00:01:10",
    ifname: "eth0",
    uptimeBaseSec: 18 * 86400 + 6 * 3600 + 22 * 60,
    ramTotalMb: 8192,
    swapTotalMb: 2048,
    cores: 4,
    baseFreqMhz: 2400,
    hasNvme: true,
    hasThermal: true,
    hasPiPower: true,
    hasSystemd: true,
    hasFirewall: true,
    hasPm2: true,
    diskMount: "/",
    diskSizeGb: 256,
    version: "3.1.0",
  },
  "pi-media": {
    id: "pi-media",
    label: "pi-media",
    hostname: "pi-media",
    os: "Debian GNU/Linux 12 (bookworm)",
    kernel: "6.6.62-rpt-rpi-2712",
    arch: "aarch64",
    ip: "192.0.2.20",
    ipv6: "2001:db8:1::20",
    mac: "d8:3a:dd:00:01:20",
    ifname: "eth0",
    uptimeBaseSec: 9 * 86400 + 14 * 3600 + 5 * 60,
    ramTotalMb: 8192,
    swapTotalMb: 4096,
    cores: 4,
    baseFreqMhz: 2400,
    hasNvme: true,
    hasThermal: true,
    hasPiPower: true,
    hasSystemd: true,
    hasFirewall: true,
    hasPm2: false,
    diskMount: "/",
    diskSizeGb: 512,
    version: "3.1.0",
  },
  "vps-edge": {
    id: "vps-edge",
    label: "vps-edge",
    hostname: "vps-edge",
    os: "Ubuntu 24.04.2 LTS",
    kernel: "6.8.0-51-generic",
    arch: "x86_64",
    ip: "10.20.0.3",
    ipv6: "fd00:20::3",
    mac: "52:54:00:12:34:03",
    ifname: "wg-pideck",
    uptimeBaseSec: 42 * 86400 + 3 * 3600 + 11 * 60,
    ramTotalMb: 2048,
    swapTotalMb: 1024,
    cores: 2,
    baseFreqMhz: 2250,
    hasNvme: false,
    hasThermal: false,
    hasPiPower: false,
    hasSystemd: true,
    hasFirewall: true,
    hasPm2: false,
    diskMount: "/",
    diskSizeGb: 40,
    version: "3.1.0",
  },
  nas: {
    id: "nas",
    label: "nas",
    hostname: "nas",
    os: "DSM 7.4.1",
    kernel: "4.4.302+",
    arch: "x86_64",
    ip: "192.0.2.30",
    ipv6: "2001:db8:1::30",
    mac: "00:11:32:aa:bb:30",
    ifname: "eth0",
    uptimeBaseSec: 64 * 86400 + 11 * 3600 + 48 * 60,
    ramTotalMb: 16384,
    swapTotalMb: 4096,
    cores: 4,
    baseFreqMhz: 2000,
    hasNvme: false,
    hasThermal: true,
    hasPiPower: false,
    hasSystemd: false,
    hasFirewall: false,
    hasPm2: false,
    diskMount: "/volume1",
    diskSizeGb: 16000,
    version: "3.1.0",
  },
};

export function getDemoHostMeta(hostId: DemoHostId): HostMeta {
  return HOST_META[hostId];
}

export function getDemoTopProcesses(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const m = computeMetricsAt(hostId, nowMs, seed);
  const templates: Record<DemoHostId, [number, string, number, number][]> = {
    local: [
      [1420, "node", 0.34, 3.8],
      [1088, "postgres", 0.22, 4.9],
      [912, "nginx", 0.14, 1.2],
      [1844, "dockerd", 0.12, 2.7],
      [2104, "containerd", 0.08, 1.9],
    ],
    "pi-media": [
      [2410, "Plex Transcoder", 0.56, 18.4],
      [1820, "Plex Media Serv", 0.18, 9.2],
      [1102, "pideck-agent", 0.06, 1.1],
      [940, "dockerd", 0.05, 2.4],
      [3108, "smbd", 0.04, 0.8],
    ],
    "vps-edge": [
      [812, "caddy", 0.42, 4.1],
      [1044, "pideck-agent", 0.14, 4.2],
      [620, "fail2ban-server", 0.09, 1.8],
      [412, "systemd-journal", 0.06, 1.3],
      [705, "sshd", 0.04, 0.7],
    ],
    nas: [
      [4112, "restic", 0.38, 6.4],
      [3210, "synoscgi", 0.16, 3.1],
      [2811, "dockerd", 0.14, 4.8],
      [1920, "smbd", 0.12, 2.2],
      [5102, "node", 0.06, 0.6],
    ],
  };
  return templates[hostId].map(([pid, name, share, mem]) => ({
    pid,
    name,
    cpuUsage: round1(clamp(m.cpu * share, 0.1, 195)),
    memUsage: mem,
  }));
}

export function getDemoSystemInfo(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const meta = HOST_META[hostId];
  const m = computeMetricsAt(hostId, nowMs, seed);
  const usedMb = Math.round((meta.ramTotalMb * m.memoryPct) / 100);
  const uptimeSec = meta.uptimeBaseSec + Math.floor((nowMs / 1000) % 86400);
  return {
    hostname: meta.hostname,
    os: meta.os,
    kernel: meta.kernel,
    architecture: meta.arch,
    uptime: formatDemoUptime(uptimeSec),
    cpu: m.cpu,
    memory: {
      used: usedMb,
      total: meta.ramTotalMb,
      percentage: m.memoryPct,
    },
    temperature: m.temperature,
    network: {
      ip: meta.ip,
      status: "Connected",
    },
    diskIO: {
      readSpeed: m.diskReadKBs,
      writeSpeed: m.diskWriteKBs,
      utilization: Math.min(100, Math.round((m.diskReadKBs + m.diskWriteKBs) / 100)),
    },
    networkBandwidth: {
      rx: m.networkRxKBs,
      tx: m.networkTxKBs,
    },
    processes: getDemoTopProcesses(hostId, nowMs, seed),
  };
}

export function getDemoRam(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const meta = HOST_META[hostId];
  const m = computeMetricsAt(hostId, nowMs, seed);
  const used = Math.round((meta.ramTotalMb * m.memoryPct) / 100);
  return {
    total: meta.ramTotalMb,
    used,
    free: Math.max(0, meta.ramTotalMb - used),
    usage: m.memoryPct,
  };
}

export function getDemoSwap(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const meta = HOST_META[hostId];
  const m = computeMetricsAt(hostId, nowMs, seed);
  const used = Math.round(meta.swapTotalMb * (hostId === "pi-media" ? 0.24 : 0.08 + (m.memoryPct / 1000)));
  return {
    total: meta.swapTotalMb,
    used,
    free: Math.max(0, meta.swapTotalMb - used),
  };
}

export function getDemoCpuFreq(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const meta = HOST_META[hostId];
  const m = computeMetricsAt(hostId, nowMs, seed);
  const scale = 0.65 + (m.cpu / 100) * 0.35;
  const freq = Math.round((meta.baseFreqMhz * scale) / 100) * 100;
  return Array.from({ length: meta.cores }, (_, i) => ({
    core: `CPU${i}`,
    freq: `${freq} MHz`,
  }));
}

export function getDemoFilesystems(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const meta = HOST_META[hostId];
  const m = computeMetricsAt(hostId, nowMs, seed);
  const sizeBytes = meta.diskSizeGb * 1024 * 1024 * 1024;
  const usedBytes = Math.round((sizeBytes * m.diskUsagePct) / 100);
  const availBytes = Math.max(0, sizeBytes - usedBytes);
  if (hostId === "nas") {
    return [
      { device: "/dev/md0", mount: "/", type: "ext4", size: 2_400_000_000, used: 1_240_000_000, avail: 1_160_000_000, pcent: 52 },
      { device: "/dev/mapper/cachedev_0", mount: "/volume1", type: "btrfs", size: sizeBytes, used: usedBytes, avail: availBytes, pcent: Math.round(m.diskUsagePct) },
    ];
  }
  return [
    { device: meta.hasNvme ? "/dev/nvme0n1p2" : "/dev/sda1", mount: "/", type: "ext4", size: sizeBytes, used: usedBytes, avail: availBytes, pcent: Math.round(m.diskUsagePct) },
    { device: meta.hasNvme ? "/dev/nvme0n1p1" : "/dev/sda15", mount: "/boot/firmware", type: "vfat", size: 536_870_912, used: 214_748_364, avail: 322_122_548, pcent: 40 },
  ];
}

/** Includes real mounts + pseudo filesystems (tmpfs, devtmpfs, overlay, squashfs, proc, sysfs, cgroup2). */
export function getDemoMounts(hostId: DemoHostId) {
  const meta = HOST_META[hostId];
  const real = hostId === "nas"
    ? [
        { device: "/dev/md0", mountpoint: "/", fstype: "ext4", options: "rw,relatime" },
        { device: "/dev/mapper/cachedev_0", mountpoint: "/volume1", fstype: "btrfs", options: "rw,noatime,space_cache=v2" },
      ]
    : [
        { device: meta.hasNvme ? "/dev/nvme0n1p2" : "/dev/sda1", mountpoint: "/", fstype: "ext4", options: "rw,noatime" },
        { device: meta.hasNvme ? "/dev/nvme0n1p1" : "/dev/sda15", mountpoint: "/boot/firmware", fstype: "vfat", options: "rw,fmask=0022,dmask=0022" },
      ];
  const pseudo = [
    { device: "tmpfs", mountpoint: "/run", fstype: "tmpfs", options: "rw,nosuid,nodev,size=819200k" },
    { device: "devtmpfs", mountpoint: "/dev", fstype: "devtmpfs", options: "rw,nosuid,noexec" },
    { device: "proc", mountpoint: "/proc", fstype: "proc", options: "rw,nosuid,nodev,noexec" },
    { device: "sysfs", mountpoint: "/sys", fstype: "sysfs", options: "rw,nosuid,nodev,noexec" },
    { device: "cgroup2", mountpoint: "/sys/fs/cgroup", fstype: "cgroup2", options: "rw,nosuid,nodev,noexec" },
    { device: "overlay", mountpoint: "/var/lib/docker/overlay2/merged", fstype: "overlay", options: "rw,relatime" },
    { device: "/dev/loop0", mountpoint: "/snap/core24/1", fstype: "squashfs", options: "ro,nodev,relatime" },
  ];
  return [...real, ...pseudo];
}

export function getDemoNvme(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED):
  | { temperature: string | null; power_on_hours: string | null; wear_leveling_count: string | null; media_errors: string | null }
  | DemoUnavailable {
  const meta = HOST_META[hostId];
  if (!meta.hasNvme) {
    return { available: false, reason: "no-device", message: "No NVMe controller found on this host." };
  }
  const m = computeMetricsAt(hostId, nowMs, seed);
  return {
    temperature: `${Math.round((m.temperature ?? 44) - 8)}°C`,
    power_on_hours: hostId === "local" ? "2,140" : "1,680",
    wear_leveling_count: hostId === "local" ? "2%" : "4%",
    media_errors: "0",
  };
}

export function getDemoThermalZones(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED):
  | { zone: string; label: string; temp: string }[]
  | DemoUnavailable {
  const meta = HOST_META[hostId];
  if (!meta.hasThermal) {
    return { available: false, reason: "no-device", message: "No thermal sensors exposed (/sys/class/thermal)." };
  }
  const m = computeMetricsAt(hostId, nowMs, seed);
  const t = m.temperature ?? 48;
  if (hostId === "nas") {
    return [
      { zone: "hwmon0", label: "Package id 0", temp: `${t.toFixed(1)}°C` },
      { zone: "hwmon1", label: "Drive Bay Avg", temp: `${(t - 7.5).toFixed(1)}°C` },
    ];
  }
  return [
    { zone: "thermal_zone0", label: "cpu-thermal", temp: `${t.toFixed(1)}°C` },
    { zone: "thermal_zone1", label: "nvme-composite", temp: `${(t - 8.2).toFixed(1)}°C` },
  ];
}

export function getDemoPowerStatus(hostId: DemoHostId):
  | { voltage: number | null; current: number | null; status: string }
  | DemoUnavailable {
  const meta = HOST_META[hostId];
  if (!meta.hasPiPower) {
    return { available: false, reason: "not-supported", message: "Raspberry Pi PMIC power telemetry is not available on this host." };
  }
  return {
    voltage: hostId === "local" ? 5.12 : 5.06,
    current: hostId === "local" ? 1.45 : 2.18,
    status: "OK (0x0)",
  };
}

export function getDemoIpConfig(hostId: DemoHostId) {
  const meta = HOST_META[hostId];
  const interfaces = [
    { ifname: meta.ifname, addr: [meta.ip], ipv6: [meta.ipv6], mac: meta.mac },
  ];
  if (hostId === "local") {
    interfaces.push({ ifname: "wg-pideck", addr: ["10.20.0.1"], ipv6: ["fd00:20::1"], mac: undefined as unknown as string });
  }
  return {
    interfaces: interfaces.map((i) => (i.mac ? i : { ifname: i.ifname, addr: i.addr, ipv6: i.ipv6 })),
  };
}

export function getDemoListeningPorts(hostId: DemoHostId) {
  if (hostId === "local") {
    return {
      listening: [
        { proto: "tcp", port: 22, ip: "0.0.0.0", desc: "ssh" },
        { proto: "tcp", port: 80, ip: "0.0.0.0", desc: "nginx" },
        { proto: "tcp", port: 443, ip: "0.0.0.0", desc: "nginx" },
        { proto: "tcp", port: 5006, ip: "127.0.0.1", desc: "pideck" },
        { proto: "tcp", port: 5432, ip: "127.0.0.1", desc: "postgresql" },
      ],
    };
  }
  if (hostId === "pi-media") {
    return {
      listening: [
        { proto: "tcp", port: 22, ip: "0.0.0.0", desc: "ssh" },
        { proto: "tcp", port: 5016, ip: "192.0.2.20", desc: "pideck-agent" },
        { proto: "tcp", port: 32400, ip: "0.0.0.0", desc: "plex" },
      ],
    };
  }
  if (hostId === "vps-edge") {
    return {
      listening: [
        { proto: "tcp", port: 22, ip: "0.0.0.0", desc: "ssh" },
        { proto: "tcp", port: 443, ip: "0.0.0.0", desc: "caddy" },
        { proto: "tcp", port: 5016, ip: "10.20.0.3", desc: "pideck-agent" },
        { proto: "udp", port: 51821, ip: "0.0.0.0", desc: "wireguard" },
      ],
    };
  }
  return {
    listening: [
      { proto: "tcp", port: 445, ip: "0.0.0.0", desc: "smbd" },
      { proto: "tcp", port: 5001, ip: "0.0.0.0", desc: "dsm-https" },
      { proto: "tcp", port: 5016, ip: "192.0.2.30", desc: "pideck-agent" },
    ],
  };
}

export function getDemoFirewallStatus(hostId: DemoHostId):
  | { engine: string; enabled: boolean; note?: string; rules: { to?: string; port?: string; proto?: string; action: string; from?: string; comment?: string }[] }
  | DemoUnavailable {
  if (!HOST_META[hostId].hasFirewall) {
    return { available: false, reason: "not-supported", message: "Not available on DSM (ufw)." };
  }
  if (hostId === "vps-edge") {
    return {
      engine: "ufw",
      enabled: true,
      rules: [
        { to: "22/tcp", action: "LIMIT IN", from: "Anywhere", comment: "ssh" },
        { to: "443/tcp", action: "ALLOW IN", from: "Anywhere", comment: "https" },
        { to: "51821/udp", action: "ALLOW IN", from: "Anywhere", comment: "wireguard" },
        { to: "5016/tcp on wg-pideck", action: "ALLOW IN", from: "10.20.0.1", comment: "pideck-agent" },
      ],
    };
  }
  return {
    engine: "ufw",
    enabled: true,
    rules: [
      { to: "22/tcp", action: "ALLOW IN", from: "192.0.2.0/24", comment: "lan-ssh" },
      { to: "443/tcp", action: "ALLOW IN", from: "Anywhere", comment: "https" },
      { to: "5016/tcp", action: "ALLOW IN", from: "192.0.2.10", comment: "pideck-agent" },
    ],
  };
}

export function getDemoDocker(hostId: DemoHostId, nowMs: number) {
  const created = Math.floor((nowMs - 14 * DAY_MS) / 1000);
  if (hostId === "local") {
    return {
      containers: [
        { id: "a1b2c3d40001", name: "uptime-kuma", image: "louislam/uptime-kuma:2", status: "Up 18 days (healthy)", state: "running", ports: [{ private: 3001, public: 3011, ip: "127.0.0.1", type: "tcp" }], createdAt: created, labels: {} },
        { id: "a1b2c3d40002", name: "ntfy", image: "binwiederhier/ntfy:v2.11", status: "Up 18 days (healthy)", state: "running", ports: [{ private: 80, public: 8090, ip: "127.0.0.1", type: "tcp" }], createdAt: created, labels: {} },
      ],
    };
  }
  if (hostId === "pi-media") {
    return {
      containers: [
        { id: "b1b2c3d40001", name: "plex", image: "lscr.io/linuxserver/plex:latest", status: "Up 9 days (healthy)", state: "running", ports: [{ private: 32400, public: 32400, ip: "0.0.0.0", type: "tcp" }], createdAt: created, labels: {} },
        { id: "b1b2c3d40002", name: "tautulli", image: "lscr.io/linuxserver/tautulli:latest", status: "Up 9 days", state: "running", ports: [{ private: 8181, public: 8181, ip: "192.0.2.20", type: "tcp" }], createdAt: created, labels: {} },
      ],
    };
  }
  if (hostId === "vps-edge") {
    return {
      containers: [
        { id: "c1b2c3d40001", name: "caddy", image: "caddy:2-alpine", status: "Up 42 days (healthy)", state: "running", ports: [{ private: 443, public: 443, ip: "0.0.0.0", type: "tcp" }], createdAt: created, labels: {} },
      ],
    };
  }
  return {
    containers: [
      { id: "d1b2c3d40001", name: "restic-backup", image: "restic/restic:0.17", status: "Up 12 days", state: "running", ports: [], createdAt: created, labels: {} },
      { id: "d1b2c3d40002", name: "media-server", image: "lscr.io/linuxserver/plex:latest", status: "Up 64 days (healthy)", state: "running", ports: [{ private: 32400, public: 32400, ip: "192.0.2.30", type: "tcp" }], createdAt: created, labels: {} },
      { id: "d1b2c3d40003", name: "immich-server", image: "ghcr.io/immich-app/immich-server:release", status: "Up 21 days (healthy)", state: "running", ports: [{ private: 2283, public: 2283, ip: "192.0.2.30", type: "tcp" }], createdAt: created, labels: {} },
    ],
  };
}

export function getDemoPm2(hostId: DemoHostId) {
  if (!HOST_META[hostId].hasPm2) {
    return { available: false, reason: "not-installed", message: "pm2 is not installed on this host." } as DemoUnavailable;
  }
  return [
    { id: 0, name: "pideck", status: "online", cpu: "1.4%", memory: "118 MB", uptime: "18d 6h" },
    { id: 1, name: "webhook-relay", status: "online", cpu: "0.3%", memory: "54 MB", uptime: "18d 6h" },
  ];
}

export function getDemoServices(hostId: DemoHostId, nowMs: number): DemoServicesResponse {
  const since = new Date(nowMs - HOST_META[hostId].uptimeBaseSec * 1000).toISOString();
  const mk = (
    unit: string,
    description: string,
    opts: Partial<DemoServiceRow> = {},
  ): DemoServiceRow => ({
    unit,
    user: false,
    label: null,
    description,
    load: "loaded",
    active: "active",
    sub: "running",
    unitFileState: "enabled",
    type: "simple",
    result: "success",
    mainPid: 1100,
    restarts: 0,
    memory: 48 * 1024 * 1024,
    since,
    health: "ok",
    listed: true,
    ...opts,
  });

  if (hostId === "nas") {
    return { available: false, systemd: null, services: [], failedOnly: [], warnings: ["systemd is not available on DSM"] };
  }
  if (hostId === "local") {
    return {
      available: true,
      systemd: "255",
      services: [
        mk("nginx.service", "A high performance web server", { mainPid: 912, memory: 24 * 1024 * 1024 }),
        mk("postgresql@18-main.service", "PostgreSQL Cluster 18-main", { mainPid: 1088, memory: 186 * 1024 * 1024 }),
        mk("docker.service", "Docker Application Container Engine", { mainPid: 1844, memory: 96 * 1024 * 1024 }),
        mk("wg-quick@wg-pideck.service", "WireGuard via wg-quick(8) for wg-pideck", { sub: "exited", type: "oneshot", mainPid: null, memory: null }),
      ],
      failedOnly: [],
      warnings: [],
    };
  }
  if (hostId === "pi-media") {
    const failedSince = new Date(nowMs - 47 * 60_000).toISOString();
    return {
      available: true,
      systemd: "252",
      services: [
        mk("pideck-agent.service", "PiDeck Read-Only Agent", { mainPid: 1102, memory: 82 * 1024 * 1024 }),
        mk("docker.service", "Docker Application Container Engine", { mainPid: 940, memory: 88 * 1024 * 1024 }),
        mk("media-sync.service", "Media Library Archive Sync", {
          active: "failed",
          sub: "failed",
          result: "exit-code",
          mainPid: null,
          restarts: 3,
          memory: null,
          since: failedSince,
          health: "fail",
        }),
      ],
      failedOnly: [],
      warnings: [],
    };
  }
  return {
    available: true,
    systemd: "255",
    services: [
      mk("pideck-agent.service", "PiDeck Read-Only Agent", { mainPid: 1044, memory: 76 * 1024 * 1024 }),
      mk("wg-quick@wg-pideck.service", "WireGuard via wg-quick(8) for wg-pideck", { sub: "exited", type: "oneshot", mainPid: null, memory: null }),
      mk("fail2ban.service", "Fail2Ban Service", { mainPid: 620, memory: 31 * 1024 * 1024 }),
    ],
    failedOnly: [],
    warnings: [],
  };
}

export function getDemoCronJobs() {
  return [
    { schedule: "* * * * *", command: "/home/pi/bin/heartbeat-ping.sh", description: "Heartbeat probe", status: "Active" },
    { schedule: "*/5 * * * *", command: "/home/pi/bin/net-watchdog.sh >> /home/pi/logs/net-watchdog.log 2>&1", description: "Network watchdog", status: "Active" },
    { schedule: "*/15 * * * *", command: "/home/pi/bin/smart-temp-check.sh", description: "NVMe thermal check", status: "Active" },
    { schedule: "0 * * * *", command: "/home/pi/bin/sync-metrics-cache.sh", description: "Hourly cache sync", status: "Active" },
    { schedule: "15 * * * *", command: "/home/pi/bin/dns-ddns-update.sh", description: "Hourly DDNS update", status: "Active" },
    { schedule: "0 3 * * *", command: "/home/pi/bin/pg-backup.sh >> /home/pi/logs/backup.log 2>&1", description: "Daily PostgreSQL backup", status: "Active" },
    { schedule: "30 4 * * *", command: "/home/pi/bin/log-rotate-archive.sh", description: "Daily log archival", status: "Active" },
    { schedule: "0 2 * * 0", command: "/home/pi/bin/docker-prune-weekly.sh", description: "Weekly container image prune", status: "Active" },
    { schedule: "0 5 1 * *", command: "/home/pi/bin/tls-cert-audit.sh", description: "Monthly TLS certificate audit", status: "Active" },
    { schedule: "@reboot", command: "/home/pi/bin/boot-notify.sh", description: "Boot notification hook", status: "Active" },
  ];
}

export function getDemoAgentInfo(hostId: DemoHostId, fixture = true) {
  const meta = HOST_META[hostId];
  return {
    version: meta.version,
    protocolVersion: 1 as const,
    hostname: meta.hostname,
    fixture,
    platform: { os: meta.os, kernel: meta.kernel, architecture: meta.arch },
    capabilities: {
      read: true as const,
      sample: true as const,
      actions: false as const,
      logs: true,
      services: meta.hasSystemd,
      paths: [
        "/api/agent/info",
        "/api/agent/sample",
        "/api/agent/logs",
        "/api/system/info",
        "/api/metrics/ram",
        "/api/metrics/swap",
        "/api/metrics/cpu-freq",
        "/api/metrics/top-processes",
        "/api/metrics/filesystems",
        "/api/metrics/mounts",
        "/api/metrics/nvme",
        "/api/metrics/power-status",
        "/api/metrics/thermal-zones",
        "/api/metrics/firewall-status",
        "/api/metrics/ip-config",
        "/api/metrics/listening-ports",
        "/api/reboot-check",
        "/api/docker/containers",
        "/api/pm2/processes",
        "/api/services",
      ],
    },
  };
}

/** Monotonic raw counters derived strictly from `nowMs` (for /api/agent/sample in fixture agents). */
export function getDemoAgentSample(hostId: DemoHostId, nowMs: number, seed = DEFAULT_DEMO_SEED): DemoRawCounters {
  const meta = HOST_META[hostId];
  const m = computeMetricsAt(hostId, nowMs, seed);
  // Integrate roughly monotonic counters from elapsed seconds since a fixed epoch
  const epochSec = Math.max(1, Math.floor((nowMs - Date.UTC(2026, 0, 1)) / 1000));
  const totalJiffies = epochSec * meta.cores * 100;
  const busyFrac = clamp(m.cpu / 100, 0.01, 0.99);
  const idleJiffies = Math.floor(totalJiffies * (1 - busyFrac));
  const readSectors = Math.floor(epochSec * Math.max(10, m.diskReadKBs) * 2);
  const writeSectors = Math.floor(epochSec * Math.max(10, m.diskWriteKBs) * 2);
  const rxBytes = Math.floor(epochSec * Math.max(10, m.networkRxKBs) * 1024);
  const txBytes = Math.floor(epochSec * Math.max(10, m.networkTxKBs) * 1024);
  const ram = getDemoRam(hostId, nowMs, seed);
  const svcs = getDemoServices(hostId, nowMs);

  const out: DemoRawCounters = {
    sampledAt: new Date(nowMs).toISOString(),
    bootId: `00000000-demo-4000-8000-${hostId.replace(/[^a-z0-9]/g, "").padEnd(12, "0").slice(0, 12)}`,
    hostname: meta.hostname,
    cpu: { total: totalJiffies, idle: idleJiffies },
    disk: { readSectors, writeSectors },
    net: { rxBytes, txBytes },
    memory: { totalMb: ram.total, usedMb: ram.used, percentage: ram.usage },
    temperature: m.temperature,
    diskUsage: Math.round(m.diskUsagePct),
  };
  if (svcs.available) {
    out.services = svcs.services.map((s) => ({
      unit: s.unit,
      user: s.user,
      listed: s.listed,
      health: s.health,
      state: s.active,
      since: s.since,
    }));
  }
  return out;
}

/** Active + recently resolved alerts across the 4-host fleet at `nowMs`. */
export function getDemoAlerts(nowMs: number, seed = DEFAULT_DEMO_SEED, hostFilter: string = "all"): DemoAlert[] {
  const alerts: DemoAlert[] = [];

  // 1) pi-media: failed systemd unit (always open)
  alerts.push({
    id: 101,
    hostId: "pi-media",
    hostLabel: "pi-media",
    type: "service:media-sync.service",
    severity: "warning",
    message: "media-sync.service is failed",
    startedAt: new Date(nowMs - 47 * 60_000).toISOString(),
    resolvedAt: null,
    suppressed: false,
  });

  // 2) pi-media: hourly temperature spike > 70 °C during minutes 10..20 of each hour
  const spike = piMediaThermalSpike(nowMs);
  const piMetrics = computeMetricsAt("pi-media", nowMs, seed);
  if (spike.inSpike) {
    alerts.push({
      id: 102,
      hostId: "pi-media",
      hostLabel: "pi-media",
      type: "temperature",
      severity: "warning",
      message: `Temperature above 70 °C (${(piMetrics.temperature ?? 73.2).toFixed(1)} °C)`,
      startedAt: new Date(spike.spikeStartMs + 60_000).toISOString(),
      resolvedAt: null,
      suppressed: false,
    });
  } else {
    // Recently resolved temperature alert from the most recent completed spike within the last hour
    const lastSpikeEnd = nowMs >= spike.spikeEndMs ? spike.spikeEndMs : spike.spikeEndMs - HOUR_MS;
    const lastSpikeStart = lastSpikeEnd - 9 * 60_000;
    if (nowMs - lastSpikeEnd <= HOUR_MS) {
      alerts.push({
        id: 102,
        hostId: "pi-media",
        hostLabel: "pi-media",
        type: "temperature",
        severity: "warning",
        message: "Temperature above 70 °C (74.1 °C)",
        startedAt: new Date(lastSpikeStart).toISOString(),
        resolvedAt: new Date(lastSpikeEnd).toISOString(),
        suppressed: false,
      });
    }
  }

  // 3) nas: /volume1 above 90% (always open)
  const nasMetrics = computeMetricsAt("nas", nowMs, seed);
  alerts.push({
    id: 103,
    hostId: "nas",
    hostLabel: "nas",
    type: "disk",
    severity: "warning",
    message: `Disk usage above 90% (${nasMetrics.diskUsagePct.toFixed(1)}%)`,
    startedAt: new Date(nowMs - 6 * HOUR_MS).toISOString(),
    resolvedAt: null,
    suppressed: false,
  });

  // 4) vps-edge: offline for 6 min every 40 min (opens alert after 5 min of outage, resolves on reconnect)
  const vpsAvail = hostAvailabilityAt("vps-edge", nowMs);
  if (!vpsAvail.online && vpsAvail.outageStartMs !== null) {
    const downMs = nowMs - vpsAvail.outageStartMs;
    if (downMs >= 5 * 60_000) {
      alerts.push({
        id: 104,
        hostId: "vps-edge",
        hostLabel: "vps-edge",
        type: "offline",
        severity: "critical",
        message: `Not answering since ${new Date(vpsAvail.outageStartMs).toISOString()}`,
        startedAt: new Date(vpsAvail.outageStartMs).toISOString(),
        resolvedAt: null,
        suppressed: false,
      });
    }
  } else {
    // Show the resolved alert from the previous 40-min cycle if within the last 60 min
    const cycleMs = 40 * 60_000;
    const prevCycleEnd = Math.floor(nowMs / cycleMs) * cycleMs;
    if (nowMs - prevCycleEnd <= HOUR_MS) {
      alerts.push({
        id: 104,
        hostId: "vps-edge",
        hostLabel: "vps-edge",
        type: "offline",
        severity: "critical",
        message: `Not answering since ${new Date(prevCycleEnd - 6 * 60_000).toISOString()}`,
        startedAt: new Date(prevCycleEnd - 6 * 60_000).toISOString(),
        resolvedAt: new Date(prevCycleEnd).toISOString(),
        suppressed: false,
      });
    }
  }

  return hostFilter === "all" ? alerts : alerts.filter((a) => a.hostId === hostFilter);
}

export function getDemoHosts(nowMs: number): DemoHostSummary[] {
  return DEMO_HOST_IDS.map((id) => {
    const meta = HOST_META[id];
    const avail = hostAvailabilityAt(id, nowMs);
    return {
      id,
      label: meta.label,
      local: id === "local",
      status: avail.online ? "online" : "offline",
      version: meta.version,
      lastSeen: new Date(avail.lastSeenMs).toISOString(),
      history: "ok",
      logs: true,
      services: meta.hasSystemd,
      ...(id !== "local" ? { fixture: true } : {}),
      protocolVersion: 1,
      capabilities: { sample: true, logs: true, services: meta.hasSystemd, paths: true },
      platform: { os: meta.os, kernel: meta.kernel, architecture: meta.arch },
    };
  });
}

export function getDemoOverview(nowMs: number, seed = DEFAULT_DEMO_SEED) {
  const hosts = getDemoHosts(nowMs);
  const openAlerts = getDemoAlerts(nowMs, seed, "all").filter((a) => a.resolvedAt === null);
  return {
    generatedAt: new Date(nowMs).toISOString(),
    historyHours: 24,
    rollupDays: 90,
    hosts: hosts.map((h) => {
      const m = computeMetricsAt(h.id, nowMs, seed);
      const svcs = getDemoServices(h.id, nowMs);
      const listed = svcs.services.filter((s) => s.listed);
      const servicesSummary = svcs.available
        ? {
            listed: listed.length,
            ok: listed.filter((s) => s.health === "ok").length,
            failed: svcs.services.filter((s) => s.health === "fail").map((s) => s.unit),
            down: svcs.services.filter((s) => s.health === "warn").map((s) => s.unit),
          }
        : null;
      const cpuSparkline = h.status === "online"
        ? Array.from({ length: 12 }, (_, idx) => {
            const sampleAt = nowMs - (11 - idx) * 5 * 60_000;
            return Math.round(computeMetricsAt(h.id, sampleAt, seed).cpu);
          })
        : [];
      return {
        ...h,
        sample: h.status === "online"
          ? {
              at: new Date(nowMs - 15_000).toISOString(),
              cpu: Math.round(m.cpu),
              memory: m.memoryPct,
              temperature: m.temperature,
              diskUsage: Math.round(m.diskUsagePct),
              rxKBs: m.networkRxKBs,
              txKBs: m.networkTxKBs,
            }
          : null,
        cpuSparkline,
        alerts: openAlerts.filter((a) => a.hostId === h.id),
        quietUntil: null,
        servicesSummary,
      };
    }),
  };
}

export function getDemoInventory(nowMs: number) {
  const capturedAt = new Date(nowMs - 5 * 60_000).toISOString();
  const previousAt = new Date(nowMs - 24 * HOUR_MS).toISOString();
  return {
    retentionDays: 30,
    hosts: DEMO_HOST_IDS.map((id) => {
      const meta = HOST_META[id];
      const svcs = getDemoServices(id, nowMs);
      const docker = getDemoDocker(id, nowMs);
      const pm2 = getDemoPm2(id);
      return {
        hostId: id,
        current: {
          capturedAt,
          os: meta.os,
          kernel: meta.kernel,
          architecture: meta.arch,
          version: meta.version,
          protocolVersion: 1,
          capabilities: { sample: true, logs: true, services: meta.hasSystemd, paths: true },
          services: svcs.available ? svcs.services.map((s) => ({ unit: s.unit, user: s.user, listed: s.listed })) : null,
          dockerCount: docker.containers.length,
          pm2Count: Array.isArray(pm2) ? pm2.length : null,
        },
        previousAt,
        changedFields: id === "pi-media" ? ["kernel"] : [],
      };
    }),
  };
}

export function getDemoAlertPolicies() {
  return {
    temperatureThreshold: 70,
    temperatureResolveAt: 67,
    temperatureOpenSamples: 2,
    diskThreshold: 90,
    diskResolveAt: 85,
    diskOpenSamples: 2,
  };
}

export { getDemoHistory, hostAvailabilityAt, piMediaThermalSpike, computeMetricsAt };
export type { DemoHistoryRange };
