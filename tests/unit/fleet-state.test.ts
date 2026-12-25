// One shared function decides a host's state (services, stale samples, alerts,
// quiet windows, offline) — sidebar, table, cards, counts and the dashboard header
// all read it, so they cannot disagree.
import { describe, expect, it } from "vitest";
import { hostStateOf, tileState } from "@/hosts/fleet-view";

const base = { status: "online", alerts: [] as unknown[], sample: { at: "2026-06-15T11:59:00Z" }, servicesSummary: { listed: 4, ok: 4, failed: [], down: [] }, quietUntil: null };
const gen = "2026-06-15T12:00:00Z";

describe("tileState (shared host-state function)", () => {
  it("healthy online host with fresh sample", () => {
    expect(tileState(base, gen)).toBe("healthy");
  });
  it("failed-service-only host is attention (and would show a problems row)", () => {
    expect(tileState({ ...base, servicesSummary: { listed: 4, ok: 3, failed: ["media-sync.service"], down: [] } }, gen)).toBe("attention");
  });
  it("offline host without any alert is offline (its own state, also a problems row)", () => {
    expect(tileState({ ...base, status: "offline", sample: null }, gen)).toBe("offline");
  });
  it("a workstation that is off is \"away\", also with an old alert; online it is like any host", () => {
    const off = { ...base, workstation: true, status: "offline", sample: null };
    expect(tileState(off, gen)).toBe("away");
    expect(tileState({ ...off, alerts: [{ id: 1 }] }, gen)).toBe("away");
    expect(tileState({ ...base, workstation: true, alerts: [{ id: 1 }] }, gen)).toBe("attention");
    expect(tileState({ ...base, workstation: true, status: "auth-error" }, gen)).toBe("attention");
  });
  it("open alert is attention; quiet window suppresses alerts but not a stale sample", () => {
    expect(tileState({ ...base, alerts: [{ id: 1 }] }, gen)).toBe("attention");
    expect(tileState({ ...base, alerts: [{ id: 1 }], quietUntil: "2026-06-15T13:00:00Z" }, gen)).toBe("healthy");
    expect(tileState({ ...base, sample: { at: "2026-06-15T11:00:00Z" } }, gen)).toBe("attention");
  });
  it("missing sample on an online host is attention", () => {
    expect(tileState({ ...base, sample: null }, gen)).toBe("attention");
  });
  it("hostStateOf agrees with tileState", () => {
    expect(hostStateOf({ status: "offline", alertCount: 0, sampleStale: false, servicesNeedAttention: false })).toBe("offline");
    expect(hostStateOf({ status: "online", alertCount: 0, sampleStale: false, servicesNeedAttention: true })).toBe("attention");
    expect(hostStateOf({ status: "online", alertCount: 0, sampleStale: false, servicesNeedAttention: false })).toBe("healthy");
  });
});
