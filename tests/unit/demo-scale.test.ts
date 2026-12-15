// S6: /demo?hosts=N scale mode — clamping of bad values and deterministic
// synthetic scale hosts that reuse the fixture models.
import { describe, expect, it } from "vitest";
import {
  DEMO_HOSTS_DEFAULT,
  DEMO_HOSTS_MAX,
  DEMO_HOSTS_MIN,
  demoHostModel,
  getDemoHosts,
  getDemoOverview,
  isScaleHostId,
  parseDemoHostsParam,
  scaleHostId,
  scaleHostModel,
} from "@shared/demo-fleet";

describe("parseDemoHostsParam (?hosts=N)", () => {
  it("defaults to the standard 4-host fleet for absent or non-numeric values", () => {
    expect(parseDemoHostsParam(null)).toBe(DEMO_HOSTS_DEFAULT);
    expect(parseDemoHostsParam(undefined)).toBe(DEMO_HOSTS_DEFAULT);
    expect(parseDemoHostsParam("")).toBe(DEMO_HOSTS_DEFAULT);
    expect(parseDemoHostsParam("abc")).toBe(DEMO_HOSTS_DEFAULT);
    expect(parseDemoHostsParam("50x")).toBe(DEMO_HOSTS_DEFAULT);
  });

  it("clamps below-minimum and above-maximum values", () => {
    expect(parseDemoHostsParam("0")).toBe(DEMO_HOSTS_MIN);
    expect(parseDemoHostsParam("-1")).toBe(DEMO_HOSTS_MIN);
    expect(parseDemoHostsParam("2")).toBe(DEMO_HOSTS_MIN);
    expect(parseDemoHostsParam("1e9")).toBe(DEMO_HOSTS_MAX);
    expect(parseDemoHostsParam("999999")).toBe(DEMO_HOSTS_MAX);
  });

  it("accepts in-range values (rounded)", () => {
    expect(parseDemoHostsParam("50")).toBe(50);
    expect(parseDemoHostsParam("7")).toBe(7);
    expect(parseDemoHostsParam("50.4")).toBe(50);
  });
});

describe("scale hosts", () => {
  it("scale ids start at demo-05 and cycle the three fixture models", () => {
    expect(scaleHostId(5)).toBe("demo-05");
    expect(scaleHostId(50)).toBe("demo-50");
    expect(isScaleHostId("demo-05")).toBe(true);
    expect(isScaleHostId("demo-04")).toBe(false);
    expect(isScaleHostId("pi-media")).toBe(false);
    expect(scaleHostModel("demo-05")).toBe("pi-media");
    expect(scaleHostModel("demo-06")).toBe("vps-edge");
    expect(scaleHostModel("demo-07")).toBe("nas");
    expect(scaleHostModel("demo-08")).toBe("pi-media"); // cycles
    expect(demoHostModel("demo-08")).toBe("pi-media");
    expect(demoHostModel("nas")).toBe("nas");
  });

  it("getDemoHosts(N) is deterministic and labels scale hosts by id", () => {
    const a = getDemoHosts(1_800_000_000_000, 50);
    const b = getDemoHosts(1_800_000_000_000, 50);
    expect(a).toHaveLength(50);
    expect(a).toEqual(b); // deterministic
    expect(a.slice(0, 4).map((h) => h.id)).toEqual(["local", "pi-media", "vps-edge", "nas"]);
    expect(a[4].id).toBe("demo-05");
    expect(a[4].label).toBe("demo-05");
    expect(a[4].fixture).toBe(true);
    expect(a[4].local).toBe(false);
    // scale hosts reuse a fixture model's platform/capabilities
    expect(a[4].platform).toEqual(a[1].platform);
  });

  it("getDemoHosts default is the 4-host fleet", () => {
    expect(getDemoHosts(1_800_000_000_000)).toHaveLength(4);
    expect(getDemoHosts(1_800_000_000_000, DEMO_HOSTS_DEFAULT)).toHaveLength(4);
  });

  it("getDemoOverview(N) covers every scale host with model-based samples", () => {
    const o = getDemoOverview(1_800_000_000_000, 12345, 12);
    expect(o.hosts).toHaveLength(12);
    const scale = o.hosts.find((h) => h.id === "demo-07")!;
    expect(scale).toBeDefined();
    expect(scale.label).toBe("demo-07");
    // demo-07 models "nas": same disk-heavy shape as nas, but its own id/label
    const nas = o.hosts.find((h) => h.id === "nas")!;
    expect(scale.sample?.diskUsage).toBe(nas.sample?.diskUsage);
    expect(scale.cpuSparkline).toEqual(nas.cpuSparkline);
  });
});
