// Synthetic Apps-tab payloads: Docker, PM2, systemd services, cron jobs.
import type { DemoHostId, DemoServiceRow, DemoServicesResponse, DemoUnavailable } from "./types";
import { DAY_MS, HOST_META } from "./meta";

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

