// Container host view (3.2.1): procfs parsers and the readers/routes that use a mounted
// host /proc, /sys and /etc (compose.host.yaml). Fixtures use documentation addresses.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hexToIPv4,
  hexToIPv6,
  hostName,
  hostOsName,
  hostViewActive,
  ifaceForIPv4,
  mountFor,
  parseFibTrieLocal,
  parseIfInet6,
  parseProcMounts,
  parseProcNetSockets,
  parseProcRoute,
  readHostFilesystems,
  readHostInterfaces,
  readHostPrimaryIPv4,
  readListeningSockets,
  resetHostViewCache,
} from "../../server/services/host-view";
import networkRouter from "../../server/routes/network";
import { rebootCheckHandler } from "../../server/routes/system";
import { SystemService } from "../../server/services/system";
import { readDiskUsage } from "../../server/services/counters";

// 192.0.2.10/24 on eth0 (default route via 192.0.2.1), 198.51.100.7/24 on wlan0,
// 172.17.0.1/16 on docker0, plus loopback.
const ROUTE = [
  "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
  "eth0\t00000000\t010200C0\t0003\t0\t0\t100\t00000000\t0\t0\t0",
  "eth0\t000200C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0",
  "wlan0\t006433C6\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0",
  "docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0",
].join("\n");

const FIB = `Main:
  +-- 0.0.0.0/0 3 0 5
     |-- 0.0.0.0
        /0 universe UNICAST
     +-- 192.0.2.0/24 2 0 2
        |-- 192.0.2.0
           /24 link UNICAST
        |-- 192.0.2.10
           /32 host LOCAL
Local:
  +-- 0.0.0.0/0 3 0 5
     +-- 127.0.0.0/8 2 0 2
        |-- 127.0.0.1
           /32 host LOCAL
     |-- 172.17.0.1
        /32 host LOCAL
     +-- 192.0.2.0/24 2 0 2
        |-- 192.0.2.10
           /32 host LOCAL
        |-- 192.0.2.255
           /32 link BROADCAST
     |-- 198.51.100.7
        /32 host LOCAL
`;

// 2001:db8::10 on eth0 (global), fe80::1 on eth0 (link), ::1 on lo (host)
const INET6 = [
  "20010db8000000000000000000000010 02 40 00 00     eth0",
  "fe800000000000000000000000000001 02 40 20 80     eth0",
  "00000000000000000000000000000001 01 80 10 80       lo",
].join("\n");

const TCP = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 16061 1
   1: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 19382 2
   2: 0A0200C0:0016 0B0200C0:D431 01 00000000:00000000 02:00092B3E 00000000     0        0 99999 4`;
const TCP6 = `  sl  local_address                         remote_address                        st tx_queue
   0: 00000000000000000000000000000000:01BB 00000000000000000000000000000000:0000 0A 00000000:00000000
   1: 00000000000000000000000001000000:0CEA 00000000000000000000000000000000:0000 0A 00000000:00000000`;
const UDP = `   sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops
  169: 00000000:14E9 00000000:0000 07 00000000:00000000 00:00000000 00000000   107        0 60836575 2
  170: 0A0200C0:A1B2 0B0200C0:0035 01 00000000:00000000 00:00000000 00000000   107        0 60836576 2`;

const MOUNTS = [
  "/dev/nvme0n1p2 / ext4 rw,relatime 0 0",
  "proc /proc proc rw,nosuid 0 0",
  "tmpfs /run tmpfs rw 0 0",
  "/dev/nvme0n1p1 /boot/firmware vfat rw 0 0",
  "/dev/sda1 /mnt/backup\\040disk ext4 rw 0 0",
  "/dev/loop3 /snap/core/1 squashfs ro 0 0",
].join("\n");

describe("procfs parsers", () => {
  it("decode /proc hex addresses", () => {
    expect(hexToIPv4("0100007F")).toBe("127.0.0.1");
    expect(hexToIPv4("0A0200C0")).toBe("192.0.2.10");
    expect(hexToIPv4("00000000")).toBe("0.0.0.0");
    expect(hexToIPv6("00000000000000000000000000000000")).toBe("::");
    expect(hexToIPv6("00000000000000000000000001000000")).toBe("::1");
    expect(hexToIPv6("20010db8000000000000000000000010", false)).toBe("2001:db8::10");
    expect(hexToIPv6("not-hex")).toBe("::");
  });

  it("keep only listening TCP and bound UDP sockets", () => {
    expect(parseProcNetSockets(TCP, "tcp", false)).toEqual([
      { proto: "tcp", ip: "0.0.0.0", port: 22 },
      { proto: "tcp", ip: "127.0.0.1", port: 8080 },
    ]);
    expect(parseProcNetSockets(TCP6, "tcp", true)).toEqual([
      { proto: "tcp", ip: "::", port: 443 },
      { proto: "tcp", ip: "::1", port: 3306 },
    ]);
    expect(parseProcNetSockets(UDP, "udp", false)).toEqual([{ proto: "udp", ip: "0.0.0.0", port: 5353 }]);
    expect(parseProcNetSockets("header only", "tcp", false)).toEqual([]);
  });

  it("map local addresses to interfaces through the routing table", () => {
    const routes = parseProcRoute(ROUTE);
    expect(routes[0]).toMatchObject({ iface: "eth0", dest: 0, mask: 0, gateway: "192.0.2.1" });
    expect(parseFibTrieLocal(FIB)).toEqual(["192.0.2.10", "127.0.0.1", "172.17.0.1", "198.51.100.7"]);
    expect(ifaceForIPv4("192.0.2.10", routes)).toBe("eth0");
    expect(ifaceForIPv4("198.51.100.7", routes)).toBe("wlan0");
    expect(ifaceForIPv4("172.17.0.1", routes)).toBe("docker0");
    expect(ifaceForIPv4("203.0.113.5", routes)).toBeNull(); // only the default route matches: no interface
    expect(parseIfInet6(INET6)).toEqual([{ iface: "eth0", address: "2001:db8::10" }]);
  });

  it("parse the mount table (octal escapes) and find the mount that holds a path", () => {
    const mounts = parseProcMounts(MOUNTS);
    expect(mounts[4]).toEqual({ device: "/dev/sda1", mountpoint: "/mnt/backup disk", fstype: "ext4", options: "rw" });
    expect(mountFor("/etc/hostname", mounts)?.mountpoint).toBe("/");
    expect(mountFor("/boot/firmware/config.txt", mounts)?.device).toBe("/dev/nvme0n1p1");
    expect(mountFor("/boot/firmwarex", mounts)?.mountpoint).toBe("/");
  });
});

describe("host view readers (fake host /proc, /sys, /etc)", () => {
  let root: string;
  const saved = { ...process.env };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-hostview-"));
    const net = path.join(root, "proc/1/net");
    fs.mkdirSync(net, { recursive: true });
    for (const [f, t] of Object.entries({ route: ROUTE, fib_trie: FIB, if_inet6: INET6, tcp: TCP, tcp6: TCP6, udp: UDP, udp6: "header\n" })) {
      fs.writeFileSync(path.join(net, f), t);
    }
    fs.writeFileSync(path.join(root, "proc/1/mounts"), MOUNTS);
    for (const [i, mac, state] of [["eth0", "02:00:00:00:00:0a", "up"], ["wlan0", "02:00:00:00:00:0b", "up"], ["docker0", "02:42:00:00:00:01", "down"]]) {
      fs.mkdirSync(path.join(root, "sys/class/net", i), { recursive: true });
      fs.writeFileSync(path.join(root, "sys/class/net", i, "address"), `${mac}\n`);
      fs.writeFileSync(path.join(root, "sys/class/net", i, "operstate"), `${state}\n`);
    }
    fs.mkdirSync(path.join(root, "etc"));
    fs.writeFileSync(path.join(root, "etc/hostname"), "pi-host\n");
    fs.writeFileSync(path.join(root, "etc/os-release"), 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 26.04 LTS"\n');
    process.env.PIDECK_PROC_ROOT = path.join(root, "proc");
    process.env.PIDECK_SYS_ROOT = path.join(root, "sys");
    process.env.PIDECK_HOST_ETC = path.join(root, "etc");
    delete process.env.PIDECK_HOSTNAME;
    delete process.env.PIDECK_DISK_MOUNT;
    resetHostViewCache();
  });

  afterEach(() => {
    process.env = { ...saved };
    resetHostViewCache();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("is active only with a mounted proc root", () => {
    expect(hostViewActive({ PIDECK_PROC_ROOT: "/host/proc" })).toBe(true);
    expect(hostViewActive({ PIDECK_PROC_ROOT: "/proc/" })).toBe(false);
    expect(hostViewActive({})).toBe(false);
  });

  it("names the host, not the container", async () => {
    expect(hostName()).toBe("pi-host");
    expect(await hostOsName()).toBe("Ubuntu 26.04 LTS");
    expect(hostName({ PIDECK_HOSTNAME: "edge-1" })).toBe("edge-1");
    expect(hostName({ PIDECK_HOSTNAME: "bad name; rm" })).toBe("pi-host"); // invalid override ignored
    resetHostViewCache();
    fs.writeFileSync(path.join(root, "etc/hostname"), "-not valid-\n");
    expect(hostName()).toBe(os.hostname()); // garbage in the file: fall back
    resetHostViewCache();
    expect(hostName({})).toBe(os.hostname()); // nothing mounted: unchanged pre-3.2.1 behaviour
    expect(await hostOsName({})).toBeNull();
  });

  it("reads the host's interfaces, primary address and listening sockets", async () => {
    const ifaces = await readHostInterfaces();
    expect(ifaces.map((i) => [i.ifname, i.addr, i.ipv6, i.mac, i.up])).toEqual([
      ["docker0", ["172.17.0.1"], [], "02:42:00:00:00:01", false],
      ["eth0", ["192.0.2.10"], ["2001:db8::10"], "02:00:00:00:00:0a", true],
      ["wlan0", ["198.51.100.7"], [], "02:00:00:00:00:0b", true],
    ]);
    expect(await readHostPrimaryIPv4()).toBe("192.0.2.10");
    expect((await readListeningSockets()).map((s) => `${s.proto}/${s.ip}:${s.port}`)).toEqual([
      "tcp/0.0.0.0:22", "tcp/127.0.0.1:8080", "tcp/:::443", "tcp/::1:3306", "udp/0.0.0.0:5353",
    ]);
  });

  it("measures the host filesystem that holds /etc through the mounted hostname file", async () => {
    const fsList = await readHostFilesystems();
    expect(fsList).toHaveLength(1);
    expect(fsList[0]).toMatchObject({ device: "/dev/nvme0n1p2", mount: "/", type: "ext4" });
    expect(fsList[0].size).toBeGreaterThan(0);
    expect(fsList[0].pcent).toBeGreaterThanOrEqual(0);
    expect(await SystemService.getFilesystemUsage()).toEqual(fsList);
    expect((await SystemService.getMountInfo()).map((m) => m.mountpoint)).toEqual(["/", "/proc", "/run", "/boot/firmware", "/mnt/backup disk"]);
    expect(await readHostFilesystems({})).toEqual([]);
    expect(await readDiskUsage(path.join(root, "etc/hostname"))).toBe(fsList[0].pcent);
  });

  it("serves host ip-config and listening ports, and says the reboot check is not visible in a container", async () => {
    process.env.PIDECK_CONTAINER = "1";
    const app = express();
    app.use("/api", networkRouter);
    app.get("/api/reboot-check", rebootCheckHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const ip = await (await fetch(`${base}/api/metrics/ip-config`)).json();
      expect(ip.interfaces.map((i: { ifname: string }) => i.ifname)).toEqual(["eth0", "wlan0"]); // docker0 down + filtered
      const ports = await (await fetch(`${base}/api/metrics/listening-ports`)).json();
      expect(ports.listening.map((p: { port: number; desc: string }) => `${p.port}:${p.desc}`)).toEqual(["22:ssh", "443:https", "3306:mysql", "5353:", "8080:http-alt"]);
      const reboot = await (await fetch(`${base}/api/reboot-check`)).json();
      expect(reboot).toMatchObject({ ok: true, rebootRequired: false, available: false });
      expect(reboot.message).toMatch(/container/);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
