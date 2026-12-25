import { isDemoInterceptorActive } from "@/lib/queryClient";
import type { HostSummary } from "./HostProvider";

export type FleetFilter = "all" | "healthy" | "attention" | "offline" | "away";
const HOSTS_HOME_PREF_KEY = "pideck:hosts-home:v1";
const SAMPLE_CADENCE_MS = 60_000;
const SAMPLE_STALE_AFTER_MS = SAMPLE_CADENCE_MS * 1.5;

export function sampleIsStale(sampleAt: string | null | undefined, generatedAt: string, thresholdMs = SAMPLE_STALE_AFTER_MS): boolean {
  if (!sampleAt) return false;
  const sampleMs = Date.parse(sampleAt);
  const generatedMs = Date.parse(generatedAt);
  return Number.isFinite(sampleMs) && Number.isFinite(generatedMs) && generatedMs - sampleMs > thresholdMs;
}

export function alertHref(hostId: string, type: string): string {
  const tab = type.startsWith("service:") ? "apps" : "dashboard";
  return hostId === "local" ? `/${tab}` : `/h/${hostId}/${tab}`;
}

/** A workstation (PIDECK_WORKSTATIONS) that is switched off: normal, not a problem. */
export const isAway = (h: { status: string; workstation?: boolean | undefined }) => h.status === "offline" && h.workstation === true;

export function hostNeedsAttention(host: Pick<HostSummary, "status" | "workstation"> & { alertCount: number; sampleStale: boolean; servicesNeedAttention: boolean }): boolean {
  if (isAway(host)) return false;
  return host.status !== "online" || host.alertCount > 0 || host.sampleStale || host.servicesNeedAttention;
}

/** The one state a host can be in — sidebar, table, cards, counts and the dashboard header all use this. */
export type HostState = "healthy" | "attention" | "offline" | "away";

export function hostStateOf(host: Pick<HostSummary, "status" | "workstation"> & { alertCount: number; sampleStale: boolean; servicesNeedAttention: boolean }): HostState {
  if (host.status === "offline") return isAway(host) ? "away" : "offline";
  if (hostNeedsAttention(host)) return "attention";
  return "healthy";
}

/**
 * The state of an /api/overview host tile, from its own fields: services count
 * (failed/down), stale or missing samples, open alerts (suppressed by a quiet
 * window) and the agent status. One function, so every surface agrees.
 */
export function tileState(
  h: {
    status: string;
    workstation?: boolean | undefined;
    alerts: readonly unknown[];
    sample: { at: string } | null;
    servicesSummary?: { failed: string[]; down: string[] } | null | undefined;
    quietUntil?: string | null | undefined;
  },
  generatedAt: string,
): HostState {
  const quiet = !!h.quietUntil && Date.parse(h.quietUntil) > Date.parse(generatedAt);
  const servicesNeedAttention = !quiet && ((h.servicesSummary?.failed.length ?? 0) > 0 || (h.servicesSummary?.down.length ?? 0) > 0);
  const sampleStale = h.status === "online" && (sampleIsStale(h.sample?.at, generatedAt) || !h.sample);
  return hostStateOf({ status: h.status as HostSummary["status"], workstation: h.workstation, alertCount: quiet ? 0 : h.alerts.length, sampleStale, servicesNeedAttention });
}

export function filterAndSortHosts<T extends Pick<HostSummary, "id" | "status" | "workstation"> & { attention: boolean }>(hosts: T[], filter: FleetFilter): T[] {
  const selected = hosts.filter((host) => {
    if (filter === "all") return true;
    if (filter === "offline") return host.status === "offline" && !isAway(host);
    if (filter === "away") return isAway(host);
    if (filter === "attention") return host.status !== "offline" && host.attention;
    return host.status === "online" && !host.attention;
  });
  const rank = (host: T) => isAway(host) ? 3 : host.status === "offline" ? 0 : host.attention ? 1 : 2;
  return selected.map((host, index) => ({ host, index })).sort((a, b) => rank(a.host) - rank(b.host) || a.index - b.index).map(({ host }) => host);
}

const hostsHomeKey = () => (isDemoInterceptorActive() ? `pideck.demo.${HOSTS_HOME_PREF_KEY}` : HOSTS_HOME_PREF_KEY);

export function hostsHomePreferenceEnabled(): boolean {
  try { return window.localStorage.getItem(hostsHomeKey()) === "true"; } catch { return false; }
}

export function setHostsHomePreference(enabled: boolean): void {
  try { window.localStorage.setItem(hostsHomeKey(), String(enabled)); } catch { /* browser storage may be disabled */ }
}

// 4.0 fleet home: cards are the default; a dense table is a remembered choice at ≥768 px
// (a plain localStorage key like the hosts-home pref, not a prefs-version bump).
const FLEET_VIEW_KEY = "pideck:fleet-view:v1";
export type FleetViewMode = "cards" | "table";
const fleetViewKey = () => (isDemoInterceptorActive() ? `pideck.demo.${FLEET_VIEW_KEY}` : FLEET_VIEW_KEY);

export function fleetViewMode(): FleetViewMode {
  try { return window.localStorage.getItem(fleetViewKey()) === "table" ? "table" : "cards"; } catch { return "cards"; }
}

export function setFleetViewMode(mode: FleetViewMode): void {
  try { window.localStorage.setItem(fleetViewKey(), mode); } catch { /* browser storage may be disabled */ }
}
