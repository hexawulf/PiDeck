// Scale mode for the synthetic demo fleet (S6): /demo?hosts=N renders N hosts
// (the 4 standard ones plus synthetic "demo-NN" hosts that reuse the three
// fixture models). Pure and deterministic — the same N always yields the same
// host list. Bad values are clamped, never trusted: text/absent -> the default
// fleet, 0/-1 -> the minimum, huge -> the maximum.
import { DEMO_FIXTURE_HOST_IDS, type AnyDemoHostId, type DemoFixtureHostId, type DemoHostId } from "./types";

export const DEMO_HOSTS_DEFAULT = 4;
export const DEMO_HOSTS_MIN = 4; // the standard fleet: hub + 3 fixtures
export const DEMO_HOSTS_MAX = 100;

/** Parse the ?hosts= query value into a valid fleet size. Deterministic. */
export function parseDemoHostsParam(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw.trim() === "") return DEMO_HOSTS_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEMO_HOSTS_DEFAULT; // text, "", "1e9x", …
  return Math.min(DEMO_HOSTS_MAX, Math.max(DEMO_HOSTS_MIN, Math.round(n)));
}

/** Synthetic host id for scale index `i` (i >= 5): "demo-05", "demo-06", … */
export function scaleHostId(i: number): AnyDemoHostId {
  return `demo-${String(i).padStart(2, "0")}` as AnyDemoHostId;
}

export function isScaleHostId(id: string): boolean {
  return /^demo-\d{2,}$/.test(id) && Number(/^demo-(\d+)$/.exec(id)![1]) >= 5;
}

/** The fixture model a scale host reuses: demo-05..07 -> pi-media, vps-edge, nas, then it cycles. */
export function scaleHostModel(id: string): DemoFixtureHostId {
  const n = Number(/^demo-(\d+)$/.exec(id)?.[1] ?? 0);
  return DEMO_FIXTURE_HOST_IDS[(n - 5) % DEMO_FIXTURE_HOST_IDS.length];
}

/** Map any demo host id (standard or scale) to the model id its data comes from. */
export function demoHostModel(id: string): DemoHostId {
  if (isScaleHostId(id)) return scaleHostModel(id);
  return id as DemoHostId;
}

export type { AnyDemoHostId };
