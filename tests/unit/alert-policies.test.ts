import { describe, expect, it } from "vitest";
import { alertPolicySchema, quietWindowCreateSchema } from "../../shared/schema";
import { DEFAULT_ALERT_POLICY, isQuiet, quietUntilForHost, type QuietWindowView } from "../../server/services/alert-policies";
import { diskVerdict, temperatureVerdict } from "../../server/services/alerts";

describe("bounded alert policies", () => {
  it("preserves shipped defaults and enforces hysteresis ranges", () => {
    expect(DEFAULT_ALERT_POLICY).toEqual({ temperatureThreshold: 70, temperatureResolveAt: 67, temperatureOpenSamples: 2, diskThreshold: 90, diskResolveAt: 85, diskOpenSamples: 2 });
    expect(alertPolicySchema.safeParse(DEFAULT_ALERT_POLICY).success).toBe(true);
    expect(alertPolicySchema.safeParse({ ...DEFAULT_ALERT_POLICY, temperatureResolveAt: 70 }).success).toBe(false);
    expect(alertPolicySchema.safeParse({ ...DEFAULT_ALERT_POLICY, diskThreshold: 100 }).success).toBe(false);
    expect(alertPolicySchema.safeParse({ ...DEFAULT_ALERT_POLICY, diskOpenSamples: 11 }).success).toBe(false);
  });

  it("keeps temperature defaults and applies configured thresholds", () => {
    expect(temperatureVerdict(71, 0)).toEqual({ active: null, hotStreak: 1 });
    expect(temperatureVerdict(76, 0, { temperatureThreshold: 75, temperatureResolveAt: 70, temperatureOpenSamples: 1 })).toEqual({ active: true, hotStreak: 1 });
  });

  it("uses disk hysteresis with bounded percentage input", () => {
    const policy = { diskThreshold: 90, diskResolveAt: 85, diskOpenSamples: 2 };
    expect(diskVerdict(95, 0, policy)).toEqual({ active: null, streak: 1 });
    expect(diskVerdict(95, 1, policy)).toEqual({ active: true, streak: 2 });
    expect(diskVerdict(88, 2, policy)).toEqual({ active: null, streak: 0 });
    expect(diskVerdict(85, 0, policy)).toEqual({ active: false, streak: 0 });
    expect(diskVerdict(101, 1, policy)).toEqual({ active: null, streak: 0 });
  });

  it("bounds quiet duration and scopes active windows without closing alert rows", () => {
    expect(quietWindowCreateSchema.safeParse({ hostId: "node_1", durationMinutes: 5 }).success).toBe(true);
    expect(quietWindowCreateSchema.safeParse({ durationMinutes: 7 * 24 * 60 }).success).toBe(true);
    expect(quietWindowCreateSchema.safeParse({ durationMinutes: 7 * 24 * 60 + 1 }).success).toBe(false);
    const at = new Date("2026-11-29T00:00:00Z");
    const windows: QuietWindowView[] = [
      { id: 1, hostId: "node_1", startsAt: at, endsAt: new Date(at.getTime() + 60_000) },
      { id: 2, hostId: null, startsAt: at, endsAt: new Date(at.getTime() + 120_000) },
    ];
    expect(isQuiet(windows.slice(0, 1), "node_1")).toBe(true);
    expect(isQuiet(windows.slice(0, 1), "node_2")).toBe(false);
    expect(isQuiet(windows.slice(1), "node_2")).toBe(true);
    expect(quietUntilForHost(windows, "node_1")).toEqual(new Date(at.getTime() + 120_000));
  });
});
