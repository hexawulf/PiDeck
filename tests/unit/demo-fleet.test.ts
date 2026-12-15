import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEMO_SEED,
  DEMO_HOST_IDS,
  getDemoAgentInfo,
  getDemoAgentLogSources,
  getDemoAgentLogTail,
  getDemoAgentSample,
  getDemoAlertPolicies,
  getDemoAlerts,
  getDemoCpuFreq,
  getDemoCronJobs,
  getDemoDocker,
  getDemoFilesystems,
  getDemoFirewallStatus,
  getDemoHistory,
  getDemoHostLogContent,
  getDemoHostLogs,
  getDemoHosts,
  getDemoInventory,
  getDemoIpConfig,
  getDemoListeningPorts,
  getDemoMounts,
  getDemoNvme,
  getDemoOverview,
  getDemoPm2,
  getDemoPowerStatus,
  getDemoRam,
  getDemoServices,
  getDemoSwap,
  getDemoSystemInfo,
  getDemoThermalZones,
  getDemoTopProcesses,
  hostAvailabilityAt,
  normalizeDemoHostId,
} from "@shared/demo-fleet";
import { alertPolicySchema } from "@shared/schema";
import { ENDPOINT_SCHEMAS } from "@/widgets/schemas";
import { hostsSchema } from "@/hosts/HostProvider";
import { alertSchema } from "@/hooks/use-alerts";
import { servicesSchema } from "@/components/services-card";
import { z } from "@shared/zod";

const DEMO_DIR = path.resolve(__dirname, "../../shared/demo-fleet");
const FIXED_CLOCK = Date.UTC(2026, 11, 5, 14, 15, 0); // minute 15 -> pi-media in thermal spike

describe("shared/demo-fleet purity and determinism", () => {
  it("contains no external deps, Node/DOM APIs, Math.random, or Date.now()", () => {
    const files = fs.readdirSync(DEMO_DIR).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const src = fs.readFileSync(path.join(DEMO_DIR, file), "utf8");
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, `${file} must not call Date.now()`).not.toMatch(/\bDate\.now\s*\(/);
      expect(code, `${file} must not call new Date()`).not.toMatch(/\bnew\s+Date\s*\(\s*\)/);
      expect(code, `${file} must not call Math.random()`).not.toMatch(/\bMath\.random\s*\(/);
      expect(code, `${file} must not import node/DOM/external packages`).not.toMatch(/from\s+["'](?!\.\/)/);
    }
  });

  it("produces byte-identical output for the same seed and clock", () => {
    const snapshot = (clock: number, seed: number) =>
      JSON.stringify({
        hosts: getDemoHosts(clock),
        overview: getDemoOverview(clock, seed),
        alerts: getDemoAlerts(clock, seed),
        inventory: getDemoInventory(clock),
        cron: getDemoCronJobs(),
        hostLogs: getDemoHostLogs(clock),
        hostLogBody: getDemoHostLogContent("app_backup", clock, seed, 50),
        perHost: DEMO_HOST_IDS.map((id) => ({
          id,
          sys: getDemoSystemInfo(id, clock, seed),
          ram: getDemoRam(id, clock, seed),
          swap: getDemoSwap(id, clock, seed),
          freq: getDemoCpuFreq(id, clock, seed),
          fs: getDemoFilesystems(id, clock, seed),
          mounts: getDemoMounts(id),
          nvme: getDemoNvme(id, clock, seed),
          thermal: getDemoThermalZones(id, clock, seed),
          power: getDemoPowerStatus(id),
          ip: getDemoIpConfig(id),
          ports: getDemoListeningPorts(id),
          fw: getDemoFirewallStatus(id),
          docker: getDemoDocker(id, clock),
          pm2: getDemoPm2(id),
          services: getDemoServices(id, clock),
          sample: getDemoAgentSample(id, clock, seed),
          history24: getDemoHistory(id, "24h", clock, seed),
          history90: getDemoHistory(id, "90d", clock, seed),
          logSources: getDemoAgentLogSources(id, clock),
        })),
      });

    expect(snapshot(FIXED_CLOCK, DEFAULT_DEMO_SEED)).toBe(snapshot(FIXED_CLOCK, DEFAULT_DEMO_SEED));
    expect(snapshot(FIXED_CLOCK, 42)).not.toBe(snapshot(FIXED_CLOCK, 43));
  });

  it("normalizes hub alias to local and rejects unknown ids", () => {
    expect(normalizeDemoHostId("hub")).toBe("local");
    expect(normalizeDemoHostId("local")).toBe("local");
    expect(normalizeDemoHostId("pi-media")).toBe("pi-media");
    expect(normalizeDemoHostId("unknown")).toBeNull();
  });
});

describe("shared/demo-fleet schema validity", () => {
  it("matches every widget endpoint Zod schema for all 4 hosts", () => {
    for (const hostId of DEMO_HOST_IDS) {
      expect(ENDPOINT_SCHEMAS["/api/system/info"].safeParse(getDemoSystemInfo(hostId, FIXED_CLOCK)).success, `${hostId} system/info`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/system/history"].safeParse(getDemoHistory(hostId, "24h", FIXED_CLOCK, DEFAULT_DEMO_SEED)).success, `${hostId} history 24h`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/system/history"].safeParse(getDemoHistory(hostId, "90d", FIXED_CLOCK, DEFAULT_DEMO_SEED)).success, `${hostId} history 90d`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/cpu-freq"].safeParse(getDemoCpuFreq(hostId, FIXED_CLOCK)).success, `${hostId} cpu-freq`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/filesystems"].safeParse(getDemoFilesystems(hostId, FIXED_CLOCK)).success, `${hostId} filesystems`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/mounts"].safeParse(getDemoMounts(hostId)).success, `${hostId} mounts`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/ram"].safeParse(getDemoRam(hostId, FIXED_CLOCK)).success, `${hostId} ram`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/swap"].safeParse(getDemoSwap(hostId, FIXED_CLOCK)).success, `${hostId} swap`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/nvme"].safeParse(getDemoNvme(hostId, FIXED_CLOCK)).success, `${hostId} nvme`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/thermal-zones"].safeParse(getDemoThermalZones(hostId, FIXED_CLOCK)).success, `${hostId} thermal`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/power-status"].safeParse(getDemoPowerStatus(hostId)).success, `${hostId} power`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/ip-config"].safeParse(getDemoIpConfig(hostId)).success, `${hostId} ip-config`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/listening-ports"].safeParse(getDemoListeningPorts(hostId)).success, `${hostId} ports`).toBe(true);
      expect(ENDPOINT_SCHEMAS["/api/metrics/firewall-status"].safeParse(getDemoFirewallStatus(hostId)).success, `${hostId} firewall`).toBe(true);
      expect(servicesSchema.safeParse(getDemoServices(hostId, FIXED_CLOCK)).success, `${hostId} services`).toBe(true);
      expect(getDemoTopProcesses(hostId, FIXED_CLOCK).length).toBeGreaterThanOrEqual(5);
      expect(getDemoAgentInfo(hostId).fixture).toBe(true);
    }
  });

  it("matches fleet hosts, alerts, and alert policies schemas", () => {
    expect(hostsSchema.safeParse(getDemoHosts(FIXED_CLOCK)).success).toBe(true);
    expect(z.array(alertSchema).safeParse(getDemoAlerts(FIXED_CLOCK)).success).toBe(true);
    expect(alertPolicySchema.safeParse(getDemoAlertPolicies()).success).toBe(true);
  });
});

describe("shared/demo-fleet behavioral scenarios", () => {
  it("pi-media opens temperature alert during hourly spike (min 10..20) and resolves afterwards", () => {
    const before = Date.UTC(2026, 11, 5, 14, 5, 0);
    const during = Date.UTC(2026, 11, 5, 14, 15, 0);
    const after = Date.UTC(2026, 11, 5, 14, 25, 0);

    expect(getDemoSystemInfo("pi-media", before).temperature!).toBeLessThan(70);
    expect(getDemoSystemInfo("pi-media", during).temperature!).toBeGreaterThan(70);
    expect(getDemoSystemInfo("pi-media", after).temperature!).toBeLessThanOrEqual(67);

    const openDuring = getDemoAlerts(during, DEFAULT_DEMO_SEED, "pi-media").find((a) => a.type === "temperature");
    expect(openDuring?.resolvedAt).toBeNull();

    const resolvedAfter = getDemoAlerts(after, DEFAULT_DEMO_SEED, "pi-media").find((a) => a.type === "temperature");
    expect(resolvedAfter?.resolvedAt).not.toBeNull();

    const svcAlert = getDemoAlerts(during, DEFAULT_DEMO_SEED, "pi-media").find((a) => a.type === "service:media-sync.service");
    expect(svcAlert?.resolvedAt).toBeNull();
  });

  it("vps-edge goes offline for 6 minutes every 40 minutes, opening an alert and leaving history gaps", () => {
    const onlineMs = Date.UTC(2026, 11, 5, 12, 10, 0); // offset 10 in 40-min cycle
    const offlineAlertMs = Date.UTC(2026, 11, 5, 12, 39, 30); // offset 39.5 (>5m down)
    const backMs = Date.UTC(2026, 11, 5, 12, 42, 0); // offset 2 of next cycle

    expect(hostAvailabilityAt("vps-edge", onlineMs).online).toBe(true);
    expect(hostAvailabilityAt("vps-edge", offlineAlertMs).online).toBe(false);
    expect(hostAvailabilityAt("vps-edge", backMs).online).toBe(true);

    const downAlert = getDemoAlerts(offlineAlertMs, DEFAULT_DEMO_SEED, "vps-edge").find((a) => a.type === "offline");
    expect(downAlert?.resolvedAt).toBeNull();

    const backAlert = getDemoAlerts(backMs, DEFAULT_DEMO_SEED, "vps-edge").find((a) => a.type === "offline");
    expect(backAlert?.resolvedAt).not.toBeNull();

    // 1h history for vps-edge has fewer points than hub because of the 6-min offline gap
    const vpsHist = getDemoHistory("vps-edge", "1h", backMs, DEFAULT_DEMO_SEED);
    const hubHist = getDemoHistory("local", "1h", backMs, DEFAULT_DEMO_SEED);
    expect(vpsHist.length).toBeLessThan(hubHist.length);
  });

  it("nas /volume1 starts at 93%+ and rises slowly, keeping a disk alert open", () => {
    const t0 = Date.UTC(2026, 11, 5, 0, 0, 0);
    const t1 = Date.UTC(2026, 11, 10, 0, 0, 0);
    const fs0 = getDemoFilesystems("nas", t0).find((f) => f.mount === "/volume1");
    const fs1 = getDemoFilesystems("nas", t1).find((f) => f.mount === "/volume1");
    expect(fs0!.pcent).toBeGreaterThanOrEqual(93);
    expect(fs1!.pcent).toBeGreaterThanOrEqual(fs0!.pcent);
    expect(getDemoAlerts(t0, DEFAULT_DEMO_SEED, "nas").some((a) => a.type === "disk" && a.resolvedAt === null)).toBe(true);
  });

  it("sends the units the real routes send: disk sizes in MB, NVMe temperature as a bare number", () => {
    for (const hostId of DEMO_HOST_IDS) {
      for (const fs of getDemoFilesystems(hostId, FIXED_CLOCK)) {
        expect(fs.size, `${hostId} ${fs.mount}`).toBeLessThan(100 * 1024 * 1024); // < 100 TB
        expect(Math.abs(fs.used + fs.avail - fs.size)).toBeLessThanOrEqual(1);
      }
      const nvme = getDemoNvme(hostId, FIXED_CLOCK);
      if ("temperature" in nvme) expect(nvme.temperature).toMatch(/^\d+$/);
    }
  });

  it("redacts fake secrets before returning or filtering logs", () => {
    const localLog = getDemoHostLogContent("app_backup", FIXED_CLOCK, DEFAULT_DEMO_SEED, 100);
    expect(localLog).not.toBeNull();
    expect(localLog!.redacted).toBeGreaterThan(0);
    expect(localLog!.text).toContain("[REDACTED]");
    expect(localLog!.text).not.toContain("hunter2");
    expect(localLog!.text).not.toContain("abc.def.ghi");

    // Filtering for the secret value returns 0 matches (redaction precedes filtering)
    const probed = getDemoHostLogContent("app_backup", FIXED_CLOCK, DEFAULT_DEMO_SEED, 100, "hunter2");
    expect(probed!.text).toBe("");

    const remoteTail = getDemoAgentLogTail("pi-media", "journal_media_sync", FIXED_CLOCK, DEFAULT_DEMO_SEED, 100);
    expect(remoteTail).not.toBeNull();
    expect(remoteTail!.redacted).toBeGreaterThan(0);
    expect(remoteTail!.lines.join("\n")).toContain("[REDACTED]");
    expect(remoteTail!.lines.join("\n")).not.toContain("hunter2");
  });

  it("includes both real mounts and pseudo-filesystems to exercise mount filtering", () => {
    const mounts = getDemoMounts("local");
    expect(mounts.some((m) => m.fstype === "ext4")).toBe(true);
    expect(mounts.some((m) => m.fstype === "tmpfs")).toBe(true);
    expect(mounts.some((m) => m.fstype === "overlay")).toBe(true);
  });
});
