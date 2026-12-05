// Kernel counters read straight from /proc and /sys, shared by the live
// tiles (services/system.ts) and the sampler (services/counters.ts) so both
// measure the same things the same way. No shell, no child processes.
//
//   CPU      /proc/stat "cpu" line: busy = everything but idle and iowait
//   disk     /proc/diskstats, whole physical disks only
//   network  /sys/class/net/<if>/statistics, physical interfaces only
//   memory   /proc/meminfo: used = MemTotal − MemAvailable
//
// "Physical" = the device has a `device` link in sysfs. That leaves out
// partitions (they would count a disk's I/O twice), loop/ram/zram, md and dm
// (stacked on the disks below them), and bridges, veths, docker0, WireGuard
// and tun (their traffic already passes a physical interface). Summing those
// too is what made the numbers about double on a Docker host, and made the
// network counter go *down* whenever a container's veth disappeared.
import fs from "node:fs/promises";

export type CpuJiffies = { total: number; idle: number };
export type DiskSectors = { readSectors: number; writeSectors: number };
export type NetBytes = { rxBytes: number; txBytes: number };
export type Memory = { totalMb: number; usedMb: number; percentage: number };

export type Roots = { proc?: string; sys?: string };
export const defaultProcRoot = () => process.env.PIDECK_PROC_ROOT?.trim() || "/proc";
export const defaultSysRoot = () => process.env.PIDECK_SYS_ROOT?.trim() || "/sys";

/** Parse the aggregate "cpu" line of /proc/stat. idle includes iowait. */
export function parseCpuStat(text: string): CpuJiffies | null {
  const line = text.split("\n").find((l) => l.startsWith("cpu "));
  if (!line) return null;
  const v = line.trim().split(/\s+/).slice(1, 9).map((n) => Number(n) || 0); // user nice system idle iowait irq softirq steal
  return { total: v.reduce((a, b) => a + b, 0), idle: v[3] + v[4] };
}

export async function readCpu({ proc = defaultProcRoot() }: Roots = {}): Promise<CpuJiffies | null> {
  return parseCpuStat(await fs.readFile(`${proc}/stat`, "utf8"));
}

/** Busy share (0–100, one decimal) between two readings; null when no time passed or a counter went back. */
export function cpuPercentBetween(prev: CpuJiffies, cur: CpuJiffies): number | null {
  const dTotal = cur.total - prev.total;
  const dIdle = cur.idle - prev.idle;
  if (!(dTotal > 0) || dIdle < 0) return null;
  return Math.round(Math.min(100, Math.max(0, (1 - dIdle / dTotal) * 100)) * 10) / 10;
}

const VIRTUAL_DISK = /^(loop|ram|zram|dm-|md|sr|fd|nbd)/;
const exists = (p: string) => fs.access(p).then(() => true, () => false);

// The set of devices changes rarely (a USB disk, a new NIC): look once a minute.
const LIST_TTL_MS = 60_000;
type Cached = { at: number; names: Set<string> };
const listCache = new Map<string, Cached>();
async function cachedList(key: string, load: () => Promise<Set<string>>, now = Date.now()): Promise<Set<string>> {
  const hit = listCache.get(key);
  if (hit && now - hit.at < LIST_TTL_MS) return hit.names;
  const names = await load();
  listCache.set(key, { at: now, names });
  return names;
}
/** Tests only. */
export const clearDeviceCache = () => listCache.clear();

/**
 * Whole physical disks: entries of /sys/block with a `device` link. When a
 * host shows none (unusual virtual setups), every /sys/block entry that isn't
 * a known virtual kind — still whole devices, never partitions.
 */
export async function physicalDisks({ sys = defaultSysRoot() }: Roots = {}): Promise<Set<string>> {
  return cachedList(`disk:${sys}`, async () => {
    const all = await fs.readdir(`${sys}/block`);
    const physical: string[] = [];
    for (const name of all) if (await exists(`${sys}/block/${name}/device`)) physical.push(name);
    return new Set(physical.length ? physical : all.filter((n) => !VIRTUAL_DISK.test(n)));
  });
}

/** Sum the sectors of the given devices from /proc/diskstats text. */
export function sumDiskstats(text: string, disks: ReadonlySet<string>): DiskSectors {
  let readSectors = 0;
  let writeSectors = 0;
  for (const line of text.trim().split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p.length < 14 || !disks.has(p[2])) continue;
    readSectors += Number(p[5]) || 0;
    writeSectors += Number(p[9]) || 0;
  }
  return { readSectors, writeSectors };
}

export async function readDisk(roots: Roots = {}): Promise<DiskSectors> {
  const disks = await physicalDisks(roots);
  return sumDiskstats(await fs.readFile(`${roots.proc ?? defaultProcRoot()}/diskstats`, "utf8"), disks);
}

/**
 * Physical network interfaces: those with a `device` link. A bond has none,
 * but its member interfaces do and carry the bytes. When a host shows none
 * (a container), every interface except lo, as before.
 */
export async function physicalInterfaces({ sys = defaultSysRoot() }: Roots = {}): Promise<Set<string>> {
  return cachedList(`net:${sys}`, async () => {
    const all = (await fs.readdir(`${sys}/class/net`)).filter((i) => i !== "lo");
    const physical: string[] = [];
    for (const name of all) if (await exists(`${sys}/class/net/${name}/device`)) physical.push(name);
    return new Set(physical.length ? physical : all);
  });
}

export async function readNet(roots: Roots = {}): Promise<NetBytes> {
  const sys = roots.sys ?? defaultSysRoot();
  let rxBytes = 0;
  let txBytes = 0;
  for (const iface of await physicalInterfaces(roots)) {
    try {
      rxBytes += Number(await fs.readFile(`${sys}/class/net/${iface}/statistics/rx_bytes`, "utf8")) || 0;
      txBytes += Number(await fs.readFile(`${sys}/class/net/${iface}/statistics/tx_bytes`, "utf8")) || 0;
    } catch {
      /* interface went away */
    }
  }
  return { rxBytes, txBytes };
}

export function parseMeminfo(text: string): Memory | null {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? NaN);
  const total = kb("MemTotal");
  const available = kb("MemAvailable");
  if (!Number.isFinite(total) || !Number.isFinite(available) || total <= 0) return null;
  return {
    totalMb: Math.round(total / 1024),
    usedMb: Math.round((total - available) / 1024),
    percentage: Math.round(((total - available) / total) * 100),
  };
}

/** One /proc/meminfo value in MiB (0 when absent). */
export function meminfoMb(text: string, key: string): number {
  const kb = Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? NaN);
  return Number.isFinite(kb) ? Math.round(kb / 1024) : 0;
}

export async function readMemory({ proc = defaultProcRoot() }: Roots = {}): Promise<Memory | null> {
  return parseMeminfo(await fs.readFile(`${proc}/meminfo`, "utf8"));
}

/** "1 day, 20 hours, 48 minutes" — the format of `uptime -p` without "up ". */
export function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds / 60));
  const units: [number, string][] = [
    [Math.floor(total / (60 * 24 * 7)), "week"],
    [Math.floor(total / (60 * 24)) % 7, "day"],
    [Math.floor(total / 60) % 24, "hour"],
    [total % 60, "minute"],
  ];
  const parts = units.filter(([n]) => n > 0).map(([n, u]) => `${n} ${u}${n === 1 ? "" : "s"}`);
  return parts.length ? parts.join(", ") : "0 minutes";
}

// ── Top processes from /proc/<pid>/stat (current CPU delta, no `ps` fork) ──

export type ProcStatEntry = {
  pid: number;
  name: string;
  /** utime + stime in clock ticks. */
  cpuTicks: number;
  /** Process start time in ticks since boot (guards against PID reuse). */
  startTime: number;
  /** Resident set size in pages. */
  rssPages: number;
};

export type ProcSnapshot = {
  atMs: number;
  totalCpuJiffies: number;
  cpuCount: number;
  memTotalKb: number;
  procs: Map<number, ProcStatEntry>;
};

export type TopProcessRow = { pid: number; name: string; cpu: number; mem: number };

/** Count `cpu0`, `cpu1`, ... lines in /proc/stat (minimum 1). */
export function parseCpuCount(statText: string): number {
  let n = 0;
  for (const line of statText.split("\n")) {
    if (/^cpu\d+\s/.test(line)) n++;
  }
  return Math.max(1, n);
}

/**
 * Parse one `/proc/<pid>/stat` line. The process `comm` sits inside `(...)`
 * and may contain spaces or nested parentheses, so locate the FIRST `(` and
 * the LAST `)`. Fields after `)` begin at index 0 = state (field 3 in proc(5)):
 *   11 = utime (14), 12 = stime (15), 19 = starttime (22), 21 = rss (24).
 */
export function parseProcStat(text: string): ProcStatEntry | null {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open <= 0 || close <= open) return null;
  const pid = Number(text.slice(0, open).trim());
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const name = text.slice(open + 1, close);
  if (!name) return null;
  const rest = text.slice(close + 1).trim().split(/\s+/);
  if (rest.length < 22) return null;
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  const startTime = Number(rest[19]);
  const rssPages = Number(rest[21]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime) || !Number.isFinite(startTime) || !Number.isFinite(rssPages)) {
    return null;
  }
  return {
    pid,
    name,
    cpuTicks: Math.max(0, utime) + Math.max(0, stime),
    startTime,
    rssPages: Math.max(0, rssPages),
  };
}

export const DEFAULT_MAX_PIDS = 1024;
const DEFAULT_PAGE_SIZE_BYTES = 4096;

/** Read a bounded snapshot of `/proc` processes plus aggregate CPU jiffies and MemTotal. */
export async function readProcSnapshot({
  proc = defaultProcRoot(),
  maxPids = DEFAULT_MAX_PIDS,
  now = Date.now,
}: { proc?: string; maxPids?: number; now?: () => number } = {}): Promise<ProcSnapshot | null> {
  let statText: string;
  let memText: string;
  let entries: string[];
  try {
    [statText, memText, entries] = await Promise.all([
      fs.readFile(`${proc}/stat`, "utf8"),
      fs.readFile(`${proc}/meminfo`, "utf8"),
      fs.readdir(proc),
    ]);
  } catch {
    return null;
  }
  const cpu = parseCpuStat(statText);
  const memMatch = /^MemTotal:\s+(\d+)/m.exec(memText);
  const memTotalKb = memMatch ? Number(memMatch[1]) : 0;
  if (!cpu || !(memTotalKb > 0)) return null;

  const cpuCount = parseCpuCount(statText);
  const pids: string[] = [];
  for (const name of entries) {
    if (/^\d+$/.test(name)) {
      pids.push(name);
      if (pids.length >= maxPids) break;
    }
  }

  const procs = new Map<number, ProcStatEntry>();
  // Bounded concurrency to avoid opening thousands of FDs at once.
  const BATCH = 64;
  for (let i = 0; i < pids.length; i += BATCH) {
    const slice = pids.slice(i, i + BATCH);
    const results = await Promise.all(
      slice.map((pid) => fs.readFile(`${proc}/${pid}/stat`, "utf8").catch(() => null)),
    );
    for (const raw of results) {
      if (!raw) continue;
      const parsed = parseProcStat(raw);
      if (parsed) procs.set(parsed.pid, parsed);
    }
  }

  return {
    atMs: now(),
    totalCpuJiffies: cpu.total,
    cpuCount,
    memTotalKb,
    procs,
  };
}

/**
 * Compute current top processes by %CPU between two `/proc` snapshots (like `top`),
 * ignoring vanished processes and reused PIDs (`startTime` mismatch).
 */
export function topProcessesBetween(
  prev: ProcSnapshot,
  cur: ProcSnapshot,
  limit = 5,
  pageSizeBytes = DEFAULT_PAGE_SIZE_BYTES,
): TopProcessRow[] {
  const dTotal = cur.totalCpuJiffies - prev.totalCpuJiffies;
  const pageKb = pageSizeBytes / 1024;
  const maxCpu = cur.cpuCount * 100;
  const rows: TopProcessRow[] = [];

  for (const [pid, nowEntry] of cur.procs) {
    const prevEntry = prev.procs.get(pid);
    let cpu = 0;
    if (dTotal > 0 && prevEntry && prevEntry.startTime === nowEntry.startTime) {
      const dProc = nowEntry.cpuTicks - prevEntry.cpuTicks;
      if (dProc > 0) {
        cpu = Math.min(maxCpu, (dProc / dTotal) * 100 * cur.cpuCount);
      }
    }
    const mem = cur.memTotalKb > 0 ? Math.min(100, (nowEntry.rssPages * pageKb * 100) / cur.memTotalKb) : 0;
    rows.push({
      pid,
      name: nowEntry.name,
      cpu: Math.round(cpu * 10) / 10,
      mem: Math.round(mem * 10) / 10,
    });
  }

  rows.sort((a, b) => b.cpu - a.cpu || b.mem - a.mem || a.pid - b.pid);
  return rows.slice(0, Math.max(0, limit));
}

/**
 * Stateful delta reader for top processes: reuses the previous snapshot when
 * recent (<= 60s), or takes a brief two-snapshot sample on the very first call.
 */
export function createTopProcessReader({
  proc = defaultProcRoot(),
  maxPids = DEFAULT_MAX_PIDS,
  sampleDelayMs = 200,
  maxAgeMs = 60_000,
  pageSizeBytes = DEFAULT_PAGE_SIZE_BYTES,
  now = Date.now,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}: {
  proc?: string;
  maxPids?: number;
  sampleDelayMs?: number;
  maxAgeMs?: number;
  pageSizeBytes?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
} = {}) {
  let previous: ProcSnapshot | null = null;
  let inFlight: Promise<ProcSnapshot | null> | null = null;

  const take = () => {
    inFlight ??= readProcSnapshot({ proc, maxPids, now }).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  return async function readTop(limit = 5): Promise<TopProcessRow[]> {
    const nowMs = now();
    let base = previous && nowMs - previous.atMs <= maxAgeMs && nowMs >= previous.atMs ? previous : null;
    if (!base) {
      base = await take();
      if (!base) return [];
      if (sampleDelayMs > 0) await sleep(sampleDelayMs);
    }
    const cur = await take();
    if (!cur) return [];
    previous = cur;
    return topProcessesBetween(base, cur, limit, pageSizeBytes);
  };
}
