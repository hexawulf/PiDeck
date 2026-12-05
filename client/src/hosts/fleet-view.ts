import { isDemoInterceptorActive } from "@/lib/queryClient";
import type { HostSummary } from "./HostProvider";

export type FleetFilter = "all" | "healthy" | "attention" | "offline";
export const HOSTS_HOME_PREF_KEY = "pideck:hosts-home:v1";
export const SAMPLE_CADENCE_MS = 60_000;
export const SAMPLE_STALE_AFTER_MS = SAMPLE_CADENCE_MS * 1.5;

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

export function hostNeedsAttention(host: Pick<HostSummary, "status"> & { alertCount: number; sampleStale: boolean; servicesNeedAttention: boolean }): boolean {
  return host.status !== "online" || host.alertCount > 0 || host.sampleStale || host.servicesNeedAttention;
}

export function filterAndSortHosts<T extends Pick<HostSummary, "id" | "status"> & { attention: boolean }>(hosts: T[], filter: FleetFilter): T[] {
  const selected = hosts.filter((host) => {
    if (filter === "all") return true;
    if (filter === "offline") return host.status === "offline";
    if (filter === "attention") return host.status !== "offline" && host.attention;
    return host.status === "online" && !host.attention;
  });
  const rank = (host: T) => host.status === "offline" ? 0 : host.attention ? 1 : 2;
  return selected.map((host, index) => ({ host, index })).sort((a, b) => rank(a.host) - rank(b.host) || a.index - b.index).map(({ host }) => host);
}

const hostsHomeKey = () => (isDemoInterceptorActive() ? `pideck.demo.${HOSTS_HOME_PREF_KEY}` : HOSTS_HOME_PREF_KEY);

export function hostsHomePreferenceEnabled(): boolean {
  try { return window.localStorage.getItem(hostsHomeKey()) === "true"; } catch { return false; }
}

export function setHostsHomePreference(enabled: boolean): void {
  try { window.localStorage.setItem(hostsHomeKey(), String(enabled)); } catch { /* browser storage may be disabled */ }
}
