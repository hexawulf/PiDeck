// What the machine looks like from inside a container (3.2.1).
//
// The image ships no `ip`, `ss` or `hostname`, and `df`/`mount` would describe the
// container. With compose.host.yaml the host's /proc and /sys are mounted read-only
// (PIDECK_PROC_ROOT / PIDECK_SYS_ROOT) and its /etc/hostname and /etc/os-release at
// PIDECK_HOST_ETC. Everything below reads those files directly, as the unprivileged
// container user (UID 10001, no capabilities):
//
//   <proc>/1/net/{tcp,tcp6,udp,udp6,route,fib_trie,if_inet6}  host network namespace
//   <proc>/1/mountinfo                                        host mount table
//   <etc>/hostname, <etc>/os-release                          host identity
//   statfs(<etc>/hostname)                                    size of the host fs that holds /etc
//
// Native installs (pm2/systemd) never set PIDECK_PROC_ROOT, so nothing here changes them,
// except that listening ports fall back to /proc/net when `ss` is missing.
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import { defaultProcRoot, defaultSysRoot } from "./proc";

type Env = NodeJS.ProcessEnv;

const trimSlash = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

/** True when PIDECK_PROC_ROOT points at a mounted host /proc (not the container's own). */
export function hostViewActive(env: Env = process.env): boolean {
  const p = env.PIDECK_PROC_ROOT?.trim();
  return !!p && trimSlash(p) !== "/proc";
}

/** Set by the Dockerfile. */
export function inContainer(env: Env = process.env): boolean {
  return env.PIDECK_CONTAINER === "1";
}

/** Where the host's /etc/hostname and /etc/os-release are mounted, or null. */
export function hostEtc(env: Env = process.env): string | null {
  const e = env.PIDECK_HOST_ETC?.trim();
  return e ? trimSlash(e) : null;
}

const HOSTNAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
let cachedHostName: string | null = null;

/** Test hook. */
export function resetHostViewCache(): void {
  cachedHostName = null;
}

/**
 * The machine's name: PIDECK_HOSTNAME, else <PIDECK_HOST_ETC>/hostname, else os.hostname().
 * In a container os.hostname() is the container id, which is what users saw before 3.2.1.
 */
export function hostName(env: Env = process.env): string {
  const forced = env.PIDECK_HOSTNAME?.trim();
  if (forced && HOSTNAME_RE.test(forced)) return forced;
  if (cachedHostName) return cachedHostName;
  const etc = hostEtc(env);
  if (etc) {
    try {
      const name = fs.readFileSync(`${etc}/hostname`, "utf8").trim().split(/\s+/)[0] ?? "";
      if (HOSTNAME_RE.test(name)) return (cachedHostName = name);
    } catch {
      /* not mounted: fall through */
    }
  }
  return (cachedHostName = os.hostname() || "unknown");
}

/** PRETTY_NAME from <PIDECK_HOST_ETC>/os-release, or null. */
export async function hostOsName(env: Env = process.env): Promise<string | null> {
  const etc = hostEtc(env);
  if (!etc) return null;
  try {
    const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(await fsp.readFile(`${etc}/os-release`, "utf8"));
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// procfs parsers (pure)

/** "0100007F" (little-endian u32 as /proc prints it) → "127.0.0.1". */
export function hexToIPv4(hex: string): string {
  const n = parseInt(hex, 16) >>> 0;
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff].join(".");
}

/** 32 hex chars from /proc/net/tcp6 (four little-endian u32) → compressed IPv6. */
export function hexToIPv6(hex: string, littleEndianWords = true): string {
  if (!/^[0-9A-Fa-f]{32}$/.test(hex)) return "::";
  const bytes: number[] = [];
  for (let w = 0; w < 4; w++) {
    const word = hex.slice(w * 8, w * 8 + 8);
    const b = [0, 2, 4, 6].map((i) => parseInt(word.slice(i, i + 2), 16));
    bytes.push(...(littleEndianWords ? b.reverse() : b));
  }
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  return compressIPv6(groups);
}

function compressIPv6(groups: string[]): string {
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== "0") {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === "0") j++;
    if (j - i > bestLen && j - i > 1) {
      bestStart = i;
      bestLen = j - i;
    }
    i = j;
  }
  if (bestStart < 0) return groups.join(":");
  const head = groups.slice(0, bestStart).join(":");
  const tail = groups.slice(bestStart + bestLen).join(":");
  return `${head}::${tail}`;
}

export type ProcSocket = { proto: "tcp" | "udp"; ip: string; port: number };

/**
 * Listening sockets from /proc/net/{tcp,tcp6,udp,udp6}: TCP in state 0A (LISTEN),
 * UDP in state 07 with no remote port (bound, unconnected).
 */
export function parseProcNetSockets(text: string, proto: "tcp" | "udp", v6: boolean): ProcSocket[] {
  const out: ProcSocket[] = [];
  for (const line of text.split("\n").slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4) continue;
    const [local, remote, st] = [f[1], f[2], f[3]];
    if (proto === "tcp" ? st !== "0A" : st !== "07" || !remote.endsWith(":0000")) continue;
    const [ipHex, portHex] = local.split(":");
    const port = parseInt(portHex, 16);
    if (!ipHex || !Number.isFinite(port) || port === 0) continue;
    out.push({ proto, ip: v6 ? hexToIPv6(ipHex) : hexToIPv4(ipHex), port });
  }
  return out;
}

export type ProcRoute = { iface: string; dest: number; mask: number; gateway: string };

/** /proc/net/route rows (IPv4, values as unsigned host-order numbers). */
export function parseProcRoute(text: string): ProcRoute[] {
  const toNum = (hex: string) => {
    const [a, b, c, d] = hexToIPv4(hex).split(".").map(Number);
    return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
  };
  const out: ProcRoute[] = [];
  for (const line of text.split("\n").slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 8) continue;
    out.push({ iface: f[0], dest: toNum(f[1]), gateway: hexToIPv4(f[2]), mask: toNum(f[7]) });
  }
  return out;
}

/** Local IPv4 addresses ("/32 host LOCAL" entries) from /proc/net/fib_trie, in order, deduplicated. */
export function parseFibTrieLocal(text: string): string[] {
  const seen = new Set<string>();
  let last: string | null = null;
  for (const line of text.split("\n")) {
    const leaf = /\|--\s+(\d+\.\d+\.\d+\.\d+)\s*$/.exec(line);
    if (leaf) {
      last = leaf[1];
      continue;
    }
    if (last && /\/32 host LOCAL/.test(line)) seen.add(last);
  }
  return [...seen];
}

/** Global/site IPv6 addresses per interface from /proc/net/if_inet6 (link-local and ::1 left out). */
export function parseIfInet6(text: string): Array<{ iface: string; address: string }> {
  const out: Array<{ iface: string; address: string }> = [];
  for (const line of text.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f.length < 6) continue;
    const scope = parseInt(f[3], 16);
    if (scope === 0x10 || scope === 0x20) continue; // host, link
    out.push({ iface: f[5], address: hexToIPv6(f[0], false) });
  }
  return out;
}

const ipToNum = (ip: string) => ip.split(".").reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);

/** The interface whose most specific non-default route contains ip. */
export function ifaceForIPv4(ip: string, routes: ProcRoute[]): string | null {
  const n = ipToNum(ip);
  let best: ProcRoute | null = null;
  for (const r of routes) {
    if (r.mask === 0) continue;
    if (((n & r.mask) >>> 0) !== r.dest) continue;
    if (!best || r.mask > best.mask) best = r;
  }
  return best?.iface ?? null;
}

export type MountRow = { device: string; mountpoint: string; fstype: string; options: string };

const unescapeMount = (s: string) => s.replace(/\\([0-7]{3})/g, (_m, o: string) => String.fromCharCode(parseInt(o, 8)));

/** /proc/<pid>/mounts lines. */
export function parseProcMounts(text: string): MountRow[] {
  const out: MountRow[] = [];
  for (const line of text.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4) continue;
    out.push({ device: unescapeMount(f[0]), mountpoint: unescapeMount(f[1]), fstype: f[2], options: f[3] });
  }
  return out;
}

/** Same exclusions as the native `df` filter in system/hardware.ts. */
export const PSEUDO_FS = /^(tmpfs|devtmpfs|proc|sysfs|cgroup2?|overlay|squashfs|autofs|devpts|mqueue|debugfs|tracefs|securityfs|pstore|bpf|configfs|fusectl|hugetlbfs|binfmt_misc|efivarfs|nsfs|ramfs|rpc_pipefs|nfsd|fuse\.\S+|selinuxfs)$/;

/** The mount that holds path: the longest mountpoint that is a prefix of it. */
export function mountFor(path: string, mounts: MountRow[]): MountRow | null {
  let best: MountRow | null = null;
  for (const m of mounts) {
    const mp = m.mountpoint;
    const contains = mp === "/" || path === mp || path.startsWith(`${mp}/`);
    if (contains && (!best || mp.length >= best.mountpoint.length)) best = m;
  }
  return best;
}

// ---------------------------------------------------------------------------
// readers (host view)

const procNet = (env: Env) => (hostViewActive(env) ? `${trimSlash(defaultProcRoot())}/1/net` : "/proc/net");

/** Listening TCP/UDP sockets of the host (host view) or of this namespace (native fallback without `ss`). */
export async function readListeningSockets(env: Env = process.env): Promise<ProcSocket[]> {
  const dir = procNet(env);
  const read = async (name: string, proto: "tcp" | "udp", v6: boolean) => {
    try {
      return parseProcNetSockets(await fsp.readFile(`${dir}/${name}`, "utf8"), proto, v6);
    } catch {
      return [];
    }
  };
  const all = await Promise.all([read("tcp", "tcp", false), read("tcp6", "tcp", true), read("udp", "udp", false), read("udp6", "udp", true)]);
  return all.flat();
}

export type HostInterface = { ifname: string; addr: string[]; ipv6: string[]; mac: string; up: boolean };

/** The host's interfaces with addresses, read from <proc>/1/net and <sys>/class/net. */
export async function readHostInterfaces(env: Env = process.env): Promise<HostInterface[]> {
  const dir = procNet(env);
  const sys = trimSlash(defaultSysRoot());
  const [routeText, fibText, inet6Text] = await Promise.all(
    ["route", "fib_trie", "if_inet6"].map((f) => fsp.readFile(`${dir}/${f}`, "utf8").catch(() => "")),
  );
  const routes = parseProcRoute(routeText);
  const byName = new Map<string, HostInterface>();
  const get = (ifname: string) => {
    let i = byName.get(ifname);
    if (!i) byName.set(ifname, (i = { ifname, addr: [], ipv6: [], mac: "", up: true }));
    return i;
  };
  for (const ip of parseFibTrieLocal(fibText)) {
    if (ip.startsWith("127.")) continue;
    const iface = ifaceForIPv4(ip, routes);
    if (iface) get(iface).addr.push(ip);
  }
  for (const { iface, address } of parseIfInet6(inet6Text)) get(iface).ipv6.push(address);
  for (const i of byName.values()) {
    i.mac = (await fsp.readFile(`${sys}/class/net/${i.ifname}/address`, "utf8").catch(() => "")).trim();
    const state = (await fsp.readFile(`${sys}/class/net/${i.ifname}/operstate`, "utf8").catch(() => "unknown")).trim();
    i.up = state === "up" || state === "unknown";
  }
  return [...byName.values()].sort((a, b) => a.ifname.localeCompare(b.ifname));
}

/** The host's primary IPv4: the address on the interface of the default route. */
export async function readHostPrimaryIPv4(env: Env = process.env): Promise<string | null> {
  const dir = procNet(env);
  try {
    const routes = parseProcRoute(await fsp.readFile(`${dir}/route`, "utf8"));
    const def = routes.find((r) => r.dest === 0 && r.mask === 0);
    const ifaces = await readHostInterfaces(env);
    const pick = (def && ifaces.find((i) => i.ifname === def.iface)?.addr[0]) || ifaces.find((i) => i.addr.length)?.addr[0];
    return pick ?? null;
  } catch {
    return null;
  }
}

/** The host's mount table (host view only). */
export async function readHostMounts(): Promise<MountRow[]> {
  return parseProcMounts(await fsp.readFile(`${trimSlash(defaultProcRoot())}/1/mounts`, "utf8"));
}

export type FsUsage = { device: string; mount: string; type: string; size: number; used: number; avail: number; pcent: number };

/** statfs → the same MB numbers the native `df` path reports. */
export async function statfsUsage(at: string): Promise<{ size: number; used: number; avail: number; pcent: number }> {
  const s = await fsp.statfs(at);
  const mb = (blocks: number) => Math.round((blocks * s.bsize) / 1024 / 1024);
  const used = s.blocks - s.bfree;
  const denom = used + s.bavail;
  return { size: mb(s.blocks), used: mb(used), avail: mb(s.bavail), pcent: denom > 0 ? Math.round((used / denom) * 100) : 0 };
}

/**
 * Host filesystems a container can measure: the one that holds the host's /etc
 * (normally "/"), through the mounted <etc>/hostname file. Other host filesystems are
 * not reachable from the container and are left out (the README says so).
 */
export async function readHostFilesystems(env: Env = process.env): Promise<FsUsage[]> {
  const etc = hostEtc(env);
  if (!etc) return [];
  const mounts = (await readHostMounts().catch(() => [] as MountRow[])).filter((m) => !PSEUDO_FS.test(m.fstype));
  const holder = mountFor("/etc/hostname", mounts);
  try {
    const u = await statfsUsage(`${etc}/hostname`);
    return [{ device: holder?.device ?? "host", mount: holder?.mountpoint ?? "/", type: holder?.fstype ?? "unknown", ...u }];
  } catch {
    return [];
  }
}
