// Unit tests for the 4.0 host header's pure helpers (client/src/components/host-header.tsx).
import { describe, expect, it } from "vitest";
import { ageText, hhmmss, hostProblems } from "@/components/host-header";

const GEN = "2026-06-15T12:00:00.000Z";

describe("ageText", () => {
  it("seconds, minutes, hours", () => {
    expect(ageText("2026-06-15T11:59:48.000Z", GEN)).toBe("12 s");
    expect(ageText("2026-06-15T11:57:00.000Z", GEN)).toBe("3 min");
    expect(ageText("2026-06-15T10:00:00.000Z", GEN)).toBe("2 h");
  });
  it("never negative", () => {
    expect(ageText(GEN, "2026-06-15T11:00:00.000Z")).toBe("0 s");
  });
});

describe("hhmmss", () => {
  it("24-hour clock, zero padded", () => {
    const d = new Date(GEN);
    const p = (n: number) => String(n).padStart(2, "0");
    expect(hhmmss(GEN)).toBe(`${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
  });
});

describe("hostProblems", () => {
  const base = {
    status: "online",
    alerts: [] as { resolvedAt: string | null; message: string }[],
    sample: { at: "2026-06-15T11:59:55.000Z" },
    servicesSummary: { listed: 3, ok: 3, failed: [] as string[], down: [] as string[] },
  };
  it("no problems for a quiet healthy host", () => {
    expect(hostProblems({ ...base }, GEN)).toEqual([]);
  });
  it("offline host without any alert is still a problem (offline-without-alert)", () => {
    expect(hostProblems({ ...base, status: "offline", sample: null }, GEN)).toEqual([
      "offline (no answer from the agent)",
    ]);
  });
  it("a workstation that is off has no problems", () => {
    expect(hostProblems({ ...base, status: "offline", workstation: true, sample: null, alerts: [{ resolvedAt: null, message: "Disk usage above 90%" }] }, GEN)).toEqual([]);
  });
  it("failed service only (host otherwise healthy) is a problem", () => {
    expect(hostProblems({ ...base, servicesSummary: { listed: 3, ok: 2, failed: ["nginx"], down: [] } }, GEN)).toEqual([
      "service failed: nginx",
    ]);
  });
  it("open alert is a problem; resolved or quiet-suppressed ones are not", () => {
    const alerts = [
      { resolvedAt: null, message: "Temperature above threshold" },
      { resolvedAt: "2026-06-15T11:00:00.000Z", message: "old" },
      { resolvedAt: null, suppressed: true, message: "suppressed" },
    ];
    expect(hostProblems({ ...base, alerts }, GEN)).toEqual(["Temperature above threshold"]);
    expect(hostProblems({ ...base, alerts, quietUntil: "2026-06-15T13:00:00.000Z" }, GEN)).toEqual([]);
  });
  it("a service with an open alert is listed once, a user unit included", () => {
    const alerts = [
      { resolvedAt: null, type: "service:nginx.service", message: "nginx.service is failed" },
      { resolvedAt: null, type: "service:user:sync.service", message: "sync.service (user) is inactive" },
    ];
    const servicesSummary = { listed: 3, ok: 0, failed: ["nginx.service", "other.service"], down: ["sync.service (user)"] };
    expect(hostProblems({ ...base, alerts, servicesSummary }, GEN)).toEqual(["nginx.service is failed", "sync.service (user) is inactive", "service failed: other.service"]);
  });
  it("every reason for the attention state is named: stale sample, agent version", () => {
    expect(hostProblems({ ...base, sample: { at: "2026-06-15T11:55:00.000Z" } }, GEN)).toEqual(["last sample is 5 min old"]);
    expect(hostProblems({ ...base, status: "version-mismatch" }, GEN)).toEqual(["agent version does not match this hub: update the agent"]);
  });
  it("online without a sample is a problem", () => {
    expect(hostProblems({ ...base, sample: null }, GEN)).toEqual(["no sample yet"]);
  });
  it("undefined tile (still loading) has no problems yet", () => {
    expect(hostProblems(undefined, GEN)).toEqual([]);
  });
});
