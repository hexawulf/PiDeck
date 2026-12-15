// Fleet-level synthetic data: agent info/sample, alerts, hosts, overview,
// inventory, alert policies. Pure and deterministic (never Date.now()).
import { computeMetricsAt, hostAvailabilityAt, piMediaThermalSpike } from "./history";
import { clamp, DEFAULT_DEMO_SEED } from "./prng";
import type {
  DemoAlert,
  DemoHostId,
  DemoHostSummary,
  DemoRawCounters,
} from "./types";
import { DEMO_HOST_IDS } from "./types";
import { DEMO_HOSTS_DEFAULT, demoHostModel, isScaleHostId, scaleHostId, type AnyDemoHostId } from "./scale";
import { HOST_META } from "./meta";
import { getDemoRam } from "./metrics";
import { getDemoDocker, getDemoPm2, getDemoServices } from "./apps";

const HOUR_MS = 3_600_000;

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

function demoHostSummary(id: AnyDemoHostId, nowMs: number): DemoHostSummary {
  const model = demoHostModel(id); // scale hosts reuse a fixture model's data
  const meta = HOST_META[model];
  const avail = hostAvailabilityAt(model, nowMs);
  return {
    id,
    label: isScaleHostId(id) ? id : meta.label,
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
}

/** The standard 4-host fleet plus (count - 4) synthetic scale hosts (?hosts=N). */
export function getDemoHosts(nowMs: number, count: number = DEMO_HOSTS_DEFAULT): DemoHostSummary[] {
  const ids: AnyDemoHostId[] = [...DEMO_HOST_IDS];
  for (let i = DEMO_HOST_IDS.length + 1; i <= count; i++) ids.push(scaleHostId(i));
  return ids.map((id) => demoHostSummary(id, nowMs));
}

export function getDemoOverview(nowMs: number, seed = DEFAULT_DEMO_SEED, count: number = DEMO_HOSTS_DEFAULT) {
  const hosts = getDemoHosts(nowMs, count);
  const openAlerts = getDemoAlerts(nowMs, seed, "all").filter((a) => a.resolvedAt === null);
  return {
    generatedAt: new Date(nowMs).toISOString(),
    historyHours: 24,
    rollupDays: 90,
    hosts: hosts.map((h) => {
      const model = demoHostModel(h.id);
      const m = computeMetricsAt(model, nowMs, seed);
      const svcs = getDemoServices(model, nowMs);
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
            return Math.round(computeMetricsAt(model, sampleAt, seed).cpu);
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


