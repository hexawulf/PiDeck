// Per-host static metadata for the synthetic demo fleet (pure, deterministic).
import type { DemoHostId } from "./types";

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export type HostMeta = {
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

export const HOST_META: Record<DemoHostId, HostMeta> = {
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

