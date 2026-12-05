// Pure time-driven metrics & 24h / 90d history series for the 4 synthetic hosts.
// Never calls Date.now().
import { bucketNoise, clamp, diurnalWave, round1 } from "./prng";
import type { DemoHistoryRange, DemoHistoryRow, DemoHostId } from "./types";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const DEMO_RANGE_MS: Record<DemoHistoryRange, number> = {
  "15m": 15 * MINUTE_MS,
  "1h": HOUR_MS,
  "6h": 6 * HOUR_MS,
  "24h": DAY_MS,
  "3d": 3 * DAY_MS,
  "7d": 7 * DAY_MS,
  "30d": 30 * DAY_MS,
  "90d": 90 * DAY_MS,
};

/**
 * vps-edge goes offline for 6 minutes every 40 minutes (minutes 34..39 of each 40-min cycle).
 * Returns online state and, when offline, the exact outage start timestamp.
 */
export function hostAvailabilityAt(hostId: DemoHostId, atMs: number): { online: boolean; outageStartMs: number | null; lastSeenMs: number } {
  if (hostId !== "vps-edge") {
    return { online: true, outageStartMs: null, lastSeenMs: atMs };
  }
  const cycleMs = 40 * MINUTE_MS;
  const cycleStart = Math.floor(atMs / cycleMs) * cycleMs;
  const offsetMin = (atMs - cycleStart) / MINUTE_MS;
  if (offsetMin >= 34) {
    const outageStartMs = cycleStart + 34 * MINUTE_MS;
    return { online: false, outageStartMs, lastSeenMs: outageStartMs - MINUTE_MS };
  }
  return { online: true, outageStartMs: null, lastSeenMs: atMs };
}

/**
 * pi-media thermal spike: climbs above 70 °C during minutes 10..20 of every hour,
 * opening an alert and resolving once it cools back to <= 67 °C.
 */
export function piMediaThermalSpike(atMs: number): { inSpike: boolean; spikeStartMs: number; spikeEndMs: number; extraTemp: number } {
  const hourStart = Math.floor(atMs / HOUR_MS) * HOUR_MS;
  const min = (atMs - hourStart) / MINUTE_MS;
  const spikeStartMs = hourStart + 10 * MINUTE_MS;
  const spikeEndMs = hourStart + 20 * MINUTE_MS;
  if (min >= 10 && min < 20) {
    // Smooth bell curve peaking at minute 15 (+24 °C over 51 °C baseline = 75 °C)
    const x = (min - 10) / 10; // 0..1
    const bell = Math.sin(x * Math.PI);
    return { inSpike: true, spikeStartMs, spikeEndMs, extraTemp: 20 + bell * 5.5 };
  }
  return { inSpike: false, spikeStartMs, spikeEndMs, extraTemp: 0 };
}

export type InstantMetrics = {
  cpu: number;
  memoryPct: number;
  temperature: number | null;
  diskUsagePct: number;
  diskReadKBs: number;
  diskWriteKBs: number;
  networkRxKBs: number;
  networkTxKBs: number;
};

/** Compute deterministic instantaneous metrics for a host at timestamp `atMs`. */
export function computeMetricsAt(hostId: DemoHostId, atMs: number, seed: number): InstantMetrics {
  const minuteBucket = Math.floor(atMs / MINUTE_MS);
  const wave = diurnalWave(atMs);
  const n1 = bucketNoise(seed, `${hostId}:cpu`, minuteBucket);
  const n2 = bucketNoise(seed, `${hostId}:io`, minuteBucket);
  const n3 = bucketNoise(seed, `${hostId}:net`, minuteBucket);

  if (hostId === "local") {
    // Healthy Raspberry Pi 5 hub: diurnal CPU 12–42%, steady RAM ~38%, cool 45–53 °C
    const cpu = round1(clamp(15 + wave * 24 + n1 * 4.5, 6, 62));
    const memoryPct = Math.round(clamp(36 + wave * 8 + n2 * 2, 28, 52));
    const temperature = round1(clamp(45.5 + wave * 6.5 + n1 * 1.4, 41, 58));
    const diskReadKBs = Math.round(clamp(120 + wave * 360 + n2 * 95, 20, 1200));
    const diskWriteKBs = Math.round(clamp(85 + wave * 220 + n3 * 70, 15, 900));
    const networkRxKBs = Math.round(clamp(340 + wave * 980 + n3 * 220, 40, 2800));
    const networkTxKBs = Math.round(clamp(160 + wave * 420 + n2 * 110, 20, 1400));
    return { cpu, memoryPct, temperature, diskUsagePct: 42, diskReadKBs, diskWriteKBs, networkRxKBs, networkTxKBs };
  }

  if (hostId === "pi-media") {
    // Media Pi 5: heavier transcode load + 10-min thermal spike over 70 °C every hour
    const spike = piMediaThermalSpike(atMs);
    const cpu = round1(clamp(28 + wave * 28 + (spike.inSpike ? 26 : 0) + n1 * 6, 12, 92));
    const memoryPct = Math.round(clamp(62 + wave * 10 + n2 * 3, 52, 82));
    const temperature = round1(clamp(51.5 + wave * 4.5 + spike.extraTemp + n1 * 1.1, 46, 78.5));
    const diskReadKBs = Math.round(clamp(640 + wave * 1800 + (spike.inSpike ? 1400 : 0) + n2 * 250, 80, 6500));
    const diskWriteKBs = Math.round(clamp(210 + wave * 420 + n3 * 120, 30, 1800));
    const networkRxKBs = Math.round(clamp(920 + wave * 2600 + n3 * 450, 120, 8500));
    const networkTxKBs = Math.round(clamp(1400 + wave * 3400 + (spike.inSpike ? 1600 : 0) + n2 * 520, 180, 12000));
    return { cpu, memoryPct, temperature, diskUsagePct: 68, diskReadKBs, diskWriteKBs, networkRxKBs, networkTxKBs };
  }

  if (hostId === "vps-edge") {
    // Cloud VPS over WireGuard: low CPU, no thermal sensor (null), steady edge proxy traffic
    const cpu = round1(clamp(7 + wave * 12 + n1 * 2.8, 2, 34));
    const memoryPct = Math.round(clamp(29 + wave * 5 + n2 * 1.8, 20, 44));
    const diskReadKBs = Math.round(clamp(45 + wave * 110 + n2 * 30, 5, 420));
    const diskWriteKBs = Math.round(clamp(60 + wave * 140 + n3 * 35, 10, 500));
    const networkRxKBs = Math.round(clamp(580 + wave * 1400 + n3 * 280, 90, 4500));
    const networkTxKBs = Math.round(clamp(560 + wave * 1350 + n2 * 260, 85, 4400));
    return { cpu, memoryPct, temperature: null, diskUsagePct: 51, diskReadKBs, diskWriteKBs, networkRxKBs, networkTxKBs };
  }

  // nas: Synology DSM, /volume1 at 93% and slowly rising (+0.07%/hour wrapping across 30 days)
  const dayProgress = ((atMs / HOUR_MS) % 720) / 720; // 0..1 across 30 days
  const diskUsagePct = round1(clamp(93.1 + dayProgress * 2.4, 93.1, 95.8));
  const cpu = round1(clamp(16 + wave * 18 + n1 * 4, 5, 58));
  const memoryPct = Math.round(clamp(48 + wave * 9 + n2 * 2.5, 38, 66));
  const temperature = round1(clamp(43 + wave * 5 + n1 * 1.2, 38, 54));
  const diskReadKBs = Math.round(clamp(950 + wave * 2400 + n2 * 400, 150, 9000));
  const diskWriteKBs = Math.round(clamp(780 + wave * 1900 + n3 * 350, 120, 7500));
  const networkRxKBs = Math.round(clamp(1100 + wave * 2200 + n3 * 380, 140, 8000));
  const networkTxKBs = Math.round(clamp(1650 + wave * 3100 + n2 * 460, 200, 11000));
  return { cpu, memoryPct, temperature, diskUsagePct, diskReadKBs, diskWriteKBs, networkRxKBs, networkTxKBs };
}

/** Generate history rows for 15m/1h/6h/24h (raw 1m) and 3d/7d/30d/90d (bucketed/hourly rollups). */
export function getDemoHistory(
  hostId: DemoHostId,
  range: DemoHistoryRange,
  nowMs: number,
  seed: number,
): DemoHistoryRow[] {
  const spanMs = DEMO_RANGE_MS[range];
  const stepMs =
    range === "15m" || range === "1h" ? MINUTE_MS
      : range === "6h" ? 2 * MINUTE_MS
        : range === "24h" ? 5 * MINUTE_MS
          : range === "3d" ? 15 * MINUTE_MS
            : range === "7d" ? HOUR_MS
              : range === "30d" ? 4 * HOUR_MS
                : 12 * HOUR_MS; // 90d → 180 points

  const endAligned = Math.floor(nowMs / stepMs) * stepMs;
  const startMs = endAligned - spanMs;
  const rows: DemoHistoryRow[] = [];
  let id = 1;
  for (let t = startMs; t <= endAligned; t += stepMs) {
    // Keep offline gaps as absent buckets (matching PiDeck's gap rendering)
    if (!hostAvailabilityAt(hostId, t).online) continue;
    const m = computeMetricsAt(hostId, t, seed);
    rows.push({
      id: id++,
      timestamp: new Date(t).toISOString(),
      cpuUsage: Math.round(m.cpu),
      memoryUsage: m.memoryPct,
      temperature: m.temperature === null ? null : Math.round(m.temperature),
      diskReadSpeed: m.diskReadKBs,
      diskWriteSpeed: m.diskWriteKBs,
      networkRx: m.networkRxKBs,
      networkTx: m.networkTxKBs,
    });
  }
  return rows;
}
