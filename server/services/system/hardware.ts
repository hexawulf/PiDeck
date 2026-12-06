import { exec } from "child_process";
import fs from "fs/promises";
import os from "os";
import { promisify } from "util";
import { platform, readHwmonTemperature } from "../platform";
import { meminfoMb, parseMeminfo } from "../proc";
import { hostName, hostOsName, hostViewActive, inContainer, readHostFilesystems, readHostMounts, readHostPrimaryIPv4 } from "../host-view";

const execAsync = promisify(exec);

let cachedOs: string | null = null;
let cachedIp: { value: string; at: number } | null = null;
const IP_TTL_MS = 60_000;
let temperatureWarned = false;

export async function getHostname(): Promise<string> {
  return hostName();
}

async function detectOS(): Promise<string> {
  const p = platform();
  if (p.kind === "dsm") return p.os;
  // In a container, lsb_release and /etc/os-release describe the image, not the host.
  const host = await hostOsName();
  if (host) return host;
  try {
    const { stdout } = await execAsync("lsb_release -d | cut -f2");
    if (stdout.trim()) return stdout.trim();
  } catch {
    // try os-release
  }
  try {
    const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(await fs.readFile("/etc/os-release", "utf8"));
    if (m) return m[1];
  } catch {
    // nothing else to try
  }
  return "Unknown OS";
}

export async function getOS(): Promise<string> {
  return (cachedOs ??= await detectOS());
}

export async function readTemperature(): Promise<number | null> {
  try {
    const sysRoot = process.env.PIDECK_SYS_ROOT || "/sys";
    const tempData = await fs.readFile(`${sysRoot}/class/thermal/thermal_zone0/temp`, "utf8");
    const temperatureMilliC = parseInt(tempData.trim(), 10);
    if (!isNaN(temperatureMilliC)) {
      const temperatureC = temperatureMilliC / 1000.0;
      if (temperatureC > 0 && temperatureC < 100) {
        return Math.round(temperatureC * 10) / 10;
      }
      console.warn(`Invalid temperature reading from thermal_zone0: ${temperatureC}°C`);
    }
  } catch {
    // try next method
  }

  try {
    const { stdout } = await execAsync("vcgencmd measure_temp | cut -d= -f2 | cut -d\\' -f1");
    const temp = parseFloat(stdout.trim());
    if (!isNaN(temp) && temp > 0 && temp < 100) return temp;
    if (!isNaN(temp)) console.warn(`Invalid temperature reading from vcgencmd: ${temp}°C`);
  } catch {
    // try next method
  }

  const hwmon = await readHwmonTemperature().catch(() => null);
  if (hwmon !== null) return hwmon;

  try {
    const { stdout } = await execAsync("sensors | grep -E '(Core 0|Package id 0|Tctl)' | head -1 | awk '{print $3}' | cut -d+ -f2 | cut -d° -f1");
    const temp = parseFloat(stdout.trim());
    if (!isNaN(temp) && temp > 0 && temp < 100) return temp;
    if (!isNaN(temp)) console.warn(`Invalid temperature reading from sensors: ${temp}°C`);
  } catch {
    // no sensor
  }

  if (!temperatureWarned) {
    temperatureWarned = true;
    console.warn("[system] No CPU temperature source (thermal_zone0, vcgencmd, hwmon, sensors); reporting it as unavailable");
  }
  return null;
}

async function detectIPAddress(): Promise<string> {
  // In a container, `ip` is missing and os.networkInterfaces() is the container's eth0.
  if (hostViewActive()) {
    const ip = await readHostPrimaryIPv4();
    if (ip) return ip;
  }
  try {
    const { stdout } = await execAsync("ip route get 1.1.1.1 2>/dev/null");
    const m = stdout.match(/\bsrc\s+(\d+\.\d+\.\d+\.\d+)\b/);
    if (m && m[1] !== "127.0.0.1") return m[1];
  } catch {
    // ignore
  }

  try {
    const ifaces = os.networkInterfaces();
    const names = Object.keys(ifaces).sort((a, b) => {
      if (a === "eth0") return -1;
      if (b === "eth0") return 1;
      return a.localeCompare(b);
    });
    for (const name of names) {
      if (/^(lo|docker|br-|veth|tun|tap)/i.test(name)) continue;
      for (const addr of ifaces[name] || []) {
        if (addr.family === "IPv4" && !addr.internal && addr.address !== "127.0.0.1") {
          return addr.address;
        }
      }
    }
  } catch {
    // ignore
  }

  try {
    const { stdout } = await execAsync("hostname -I 2>/dev/null");
    const m = stdout.match(/(\d+\.\d+\.\d+\.\d+)/);
    if (m && m[1] !== "127.0.0.1") return m[1];
  } catch {
    // ignore
  }

  return "127.0.0.1";
}

export async function getIPAddress(): Promise<string> {
  const now = Date.now();
  if (cachedIp && now - cachedIp.at < IP_TTL_MS) return cachedIp.value;
  const value = await detectIPAddress();
  cachedIp = { value, at: now };
  return value;
}

/** A container cannot see the host's /run/reboot-required (rebootCheckHandler says so). */
export function rebootCheckVisible(): boolean {
  return !inContainer();
}

export async function checkRebootRequired(): Promise<boolean> {
  try {
    await fs.access("/var/run/reboot-required");
    return true;
  } catch {
    return false;
  }
}

export async function getFilesystemUsage(): Promise<Array<{ device: string; mount: string; type: string; size: number; used: number; avail: number; pcent: number }>> {
  if (hostViewActive()) return readHostFilesystems();
  try {
    const { stdout } = await execAsync("df -PT --block-size=1 | awk 'NR > 1 && $2 !~ /^(tmpfs|devtmpfs|proc|sysfs|cgroup2?|overlay|squashfs)$/'");
    const lines = stdout.trim().split("\n");
    return lines
      .map((line) => {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 7) return null;
        return {
          device: parts[0],
          mount: parts[6],
          type: parts[1],
          size: Math.round((parseInt(parts[2], 10) || 0) / 1024 / 1024),
          used: Math.round((parseInt(parts[3], 10) || 0) / 1024 / 1024),
          avail: Math.round((parseInt(parts[4], 10) || 0) / 1024 / 1024),
          pcent: parseInt(parts[5], 10) || 0,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  } catch (error) {
    console.error("Error getting filesystem usage:", error);
    return [];
  }
}

export async function getMountInfo(): Promise<Array<{ device: string; mountpoint: string; fstype: string; options: string }>> {
  if (hostViewActive()) {
    try {
      return (await readHostMounts()).filter((m) => !m.device.includes("snap") && !m.mountpoint.includes("snap"));
    } catch (error) {
      console.error("Error reading host mounts:", error);
      return [];
    }
  }
  try {
    const { stdout } = await execAsync("mount | grep -v snap");
    const lines = stdout.trim().split("\n");
    return lines
      .map((line) => {
        const match = line.match(/^(.+?) on (.+?) type (.+?) \((.+?)\)$/);
        if (!match) return null;
        return { device: match[1], mountpoint: match[2], fstype: match[3], options: match[4] };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  } catch (error) {
    console.error("Error getting mount info:", error);
    return [];
  }
}

export async function getMemoryStats(): Promise<{ total: number; used: number; free: number; usage: number }> {
  try {
    const procRoot = process.env.PIDECK_PROC_ROOT || "/proc";
    const info = await fs.readFile(`${procRoot}/meminfo`, "utf8");
    const m = parseMeminfo(info);
    if (!m) return { total: 0, used: 0, free: 0, usage: 0 };
    return { total: m.totalMb, used: m.usedMb, free: meminfoMb(info, "MemFree"), usage: m.percentage };
  } catch (error) {
    console.error("Error getting memory stats:", error);
    return { total: 0, used: 0, free: 0, usage: 0 };
  }
}

export async function getSwapStats(): Promise<{ total: number; used: number; free: number }> {
  try {
    const procRoot = process.env.PIDECK_PROC_ROOT || "/proc";
    const info = await fs.readFile(`${procRoot}/meminfo`, "utf8");
    const total = meminfoMb(info, "SwapTotal");
    const free = meminfoMb(info, "SwapFree");
    return { total, used: Math.max(0, total - free), free };
  } catch (error) {
    console.error("Error getting swap stats:", error);
    return { total: 0, used: 0, free: 0 };
  }
}

export async function getCpuFrequency(): Promise<{ core: string; freq: string }[]> {
  try {
    const sysRoot = process.env.PIDECK_SYS_ROOT || "/sys";
    const cpus = await fs.readdir(`${sysRoot}/devices/system/cpu/`);
    const cpuCores = cpus.filter((cpu) => /^cpu[0-9]+$/.test(cpu));
    return Promise.all(
      cpuCores.map(async (core) => {
        try {
          const freq = await fs.readFile(`${sysRoot}/devices/system/cpu/${core}/cpufreq/scaling_cur_freq`, "utf8");
          const freqMHz = (parseInt(freq.trim(), 10) / 1000).toFixed(0);
          return { core, freq: `${freqMHz} MHz` };
        } catch {
          return { core, freq: "N/A" };
        }
      }),
    );
  } catch (error) {
    console.error("Error getting CPU frequency:", error);
    return [{ core: "cpu0", freq: "N/A" }];
  }
}
