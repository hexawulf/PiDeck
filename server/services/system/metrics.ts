import os from "os";
import type { DiskIO, NetworkBandwidth, ProcessInfo, SystemInfo } from "@shared/schema";
import {
  cpuPercentBetween,
  createTopProcessReader,
  formatUptime,
  readCpu,
  readDisk,
  readMemory,
  readNet,
  type CpuJiffies,
} from "../proc";
import { getHostname, getIPAddress, getOS, readTemperature } from "./hardware";

export type RateBaseline = {
  disk: { read: number; write: number; timestamp: number } | null;
  net: { rx: number; tx: number; timestamp: number } | null;
  cpu: CpuJiffies | null;
};
export const createRateBaseline = (): RateBaseline => ({ disk: null, net: null, cpu: null });

export type PsRow = { pid: number; name: string; cpu: number; mem: number };

/**
 * One line of `ps -eo pid,comm,%cpu,%mem`. Kept exported for callers/tests.
 */
export function parsePsLine(line: string): PsRow | null {
  const m = /^\s*(\d+)\s+(.+?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/.exec(line);
  if (!m) return null;
  const pid = Number(m[1]);
  return pid > 0 ? { pid, name: m[2], cpu: Number(m[3]), mem: Number(m[4]) } : null;
}

const topProcessesReader = createTopProcessReader();

export async function getTopProcesses(n: number = 10): Promise<PsRow[]> {
  const count = Math.max(1, Math.min(Math.floor(n), 100));
  try {
    return await topProcessesReader(count);
  } catch (error) {
    console.error("Error getting top processes:", error);
    return [];
  }
}

export async function getDiskIO(baseline: RateBaseline): Promise<DiskIO> {
  try {
    const { readSectors, writeSectors } = await readDisk();
    const now = Date.now();
    let readSpeed = 0;
    let writeSpeed = 0;

    const previousDiskStats = baseline.disk;
    if (previousDiskStats) {
      const diffSec = (now - previousDiskStats.timestamp) / 1000;
      if (diffSec > 0) {
        readSpeed = Math.max(0, ((readSectors - previousDiskStats.read) * 512) / 1024 / diffSec);
        writeSpeed = Math.max(0, ((writeSectors - previousDiskStats.write) * 512) / 1024 / diffSec);
      }
    } else {
      baseline.disk = { read: readSectors, write: writeSectors, timestamp: now };
      await new Promise((r) => setTimeout(r, 500));
      return getDiskIO(baseline);
    }

    baseline.disk = { read: readSectors, write: writeSectors, timestamp: now };
    const utilization = Math.min((readSpeed + writeSpeed) / 10, 100);
    return {
      readSpeed: Math.round(readSpeed),
      writeSpeed: Math.round(writeSpeed),
      utilization: Math.round(utilization),
    };
  } catch (error) {
    console.error("Error getting disk I/O:", error);
    return { readSpeed: 0, writeSpeed: 0, utilization: 0 };
  }
}

export async function getNetworkBandwidth(baseline: RateBaseline): Promise<NetworkBandwidth> {
  try {
    const { rxBytes: rx, txBytes: tx } = await readNet();
    const now = Date.now();
    let rxSpeed = 0;
    let txSpeed = 0;

    const previousNetworkStats = baseline.net;
    if (previousNetworkStats) {
      const diffSec = (now - previousNetworkStats.timestamp) / 1000;
      if (diffSec > 0) {
        rxSpeed = Math.max(0, (rx - previousNetworkStats.rx) / 1024 / diffSec);
        txSpeed = Math.max(0, (tx - previousNetworkStats.tx) / 1024 / diffSec);
      }
    } else {
      baseline.net = { rx, tx, timestamp: now };
      await new Promise((r) => setTimeout(r, 500));
      return getNetworkBandwidth(baseline);
    }

    baseline.net = { rx, tx, timestamp: now };
    return { rx: Math.round(rxSpeed), tx: Math.round(txSpeed) };
  } catch (error) {
    console.error("Error getting network bandwidth:", error);
    return { rx: 0, tx: 0 };
  }
}

export async function getCPUUsage(baseline: RateBaseline): Promise<number> {
  try {
    let prev = baseline.cpu;
    if (!prev) {
      prev = await readCpu();
      await new Promise((r) => setTimeout(r, 500));
    }
    const cur = await readCpu();
    if (!prev || !cur) return 0;
    const pct = cpuPercentBetween(prev, cur);
    if (pct === null) return 0;
    baseline.cpu = cur;
    return pct;
  } catch {
    return 0;
  }
}

export async function getMemoryUsage(): Promise<{ used: number; total: number; percentage: number }> {
  try {
    const m = await readMemory();
    return m ? { used: m.usedMb, total: m.totalMb, percentage: m.percentage } : { used: 0, total: 0, percentage: 0 };
  } catch {
    return { used: 0, total: 0, percentage: 0 };
  }
}

export async function getProcessList(): Promise<ProcessInfo[]> {
  try {
    return (await topProcessesReader(5)).map((p) => ({
      pid: p.pid,
      name: p.name,
      cpuUsage: p.cpu,
      memUsage: p.mem,
    }));
  } catch (error) {
    console.error("Error getting process list:", error);
    return [];
  }
}

export async function collectMetrics(baseline: RateBaseline): Promise<SystemInfo> {
  const [hostname, osName, cpu, memory, temp, ip, diskIO, networkBandwidth, processes] = await Promise.all([
    getHostname(),
    getOS(),
    getCPUUsage(baseline),
    getMemoryUsage(),
    readTemperature(),
    getIPAddress(),
    getDiskIO(baseline),
    getNetworkBandwidth(baseline),
    getProcessList(),
  ]);

  return {
    hostname,
    os: osName,
    kernel: os.release() || "unknown",
    architecture: os.machine() || "unknown",
    uptime: formatUptime(os.uptime()),
    cpu,
    memory,
    temperature: temp,
    network: { ip, status: "Connected" },
    diskIO,
    networkBandwidth,
    processes,
  };
}
