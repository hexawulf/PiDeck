// Synthetic per-metric payloads (system info, memory, disk, network, hardware).
import { computeMetricsAt } from "./history";
import { clamp, DEFAULT_DEMO_SEED, formatDemoUptime, round1 } from "./prng";
import { HOST_META } from "./meta";
import type { DemoHostId, DemoUnavailable } from "./types";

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

