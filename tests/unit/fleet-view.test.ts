import { describe, expect, it } from "vitest";
import { alertHref, filterAndSortHosts, hostNeedsAttention, sampleIsStale } from "../../client/src/hosts/fleet-view";

describe("fleet overview helpers", () => {
  it("marks samples stale only after one cadence plus grace", () => {
    const generated = "2026-11-29T00:02:00.000Z";
    expect(sampleIsStale("2026-11-29T00:00:30.000Z", generated)).toBe(false);
    expect(sampleIsStale("2026-11-29T00:00:29.999Z", generated)).toBe(true);
    expect(sampleIsStale(null, generated)).toBe(false);
    expect(sampleIsStale("bad", generated)).toBe(false);
  });

  it("sends service alert links to apps and metric alerts to dashboard", () => {
    expect(alertHref("local", "service:sshd.service")).toBe("/apps");
    expect(alertHref("node-1", "disk")).toBe("/h/node-1/dashboard");
  });

  it("filters by health and sorts offline/attention before healthy", () => {
    const hosts = [
      { id: "healthy", status: "online" as const, attention: false },
      { id: "warning", status: "online" as const, attention: true },
      { id: "offline", status: "offline" as const, attention: true },
      { id: "auth", status: "auth-error" as const, attention: true },
    ];
    expect(filterAndSortHosts(hosts, "all").map((h) => h.id)).toEqual(["offline", "warning", "auth", "healthy"]);
    expect(filterAndSortHosts(hosts, "healthy").map((h) => h.id)).toEqual(["healthy"]);
    expect(filterAndSortHosts(hosts, "attention").map((h) => h.id)).toEqual(["warning", "auth"]);
    expect(filterAndSortHosts(hosts, "offline").map((h) => h.id)).toEqual(["offline"]);
    const fleet = [{ id: "desk", status: "offline" as const, workstation: true, attention: false }, ...hosts];
    expect(filterAndSortHosts(fleet, "all").map((h) => h.id)).toEqual(["offline", "warning", "auth", "healthy", "desk"]);
    expect(filterAndSortHosts(fleet, "offline").map((h) => h.id)).toEqual(["offline"]);
    expect(filterAndSortHosts(fleet, "healthy").map((h) => h.id)).toEqual(["healthy"]);
    expect(filterAndSortHosts(fleet, "away").map((h) => h.id)).toEqual(["desk"]);
    expect(hostNeedsAttention({ status: "offline", workstation: true, alertCount: 1, sampleStale: false, servicesNeedAttention: false })).toBe(false);
    expect(hostNeedsAttention({ status: "online", alertCount: 1, sampleStale: false, servicesNeedAttention: false })).toBe(true);
  });
});
