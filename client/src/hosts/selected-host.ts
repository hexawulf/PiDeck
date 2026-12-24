// The host that Dashboard, Apps and Logs open for. On a host's page it is that
// host. Fleet, Alerts and Settings belong to no host: there it is the host you
// looked at last in this browser tab, so "pi-media → Fleet → Logs" opens
// pi-media's logs and not the hub's.
import { useEffect } from "react";
import { useLocation } from "wouter";
import { isDemoInterceptorActive } from "@/lib/queryClient";
import { useHost, useHosts, type HostSummary } from "./HostProvider";
import { HOST_ID_RE, LOCAL_HOST } from "./host-path";

const FLEET_PAGES = ["hosts", "alerts", "audit", "settings"];
/** Fleet-wide pages by page id ("hosts" is Fleet). */
export const isFleetPage = (id: string) => FLEET_PAGES.includes(id);

// per tab on purpose (sessionStorage): two tabs can look at two hosts
const KEY = "pideck:last-host:v1";
const storageKey = () => (isDemoInterceptorActive() ? `pideck.demo.${KEY}` : KEY);

function lastHost(): string {
  try {
    const id = window.sessionStorage.getItem(storageKey());
    return id && HOST_ID_RE.test(id) ? id : LOCAL_HOST;
  } catch {
    return LOCAL_HOST; // storage blocked: the hub, as on a first visit
  }
}

/** Pure: the host id for a page, given what is remembered and what the hub knows. */
export function selectHost(page: string, pageHost: string, remembered: string, known: readonly string[] | undefined): string {
  if (!isFleetPage(page)) return pageHost;
  return known && !known.includes(remembered) ? LOCAL_HOST : remembered; // a host removed since
}

export type SelectedHost = { id: string; label: string; summary: HostSummary | undefined };

export function useSelectedHost(): SelectedHost {
  const host = useHost();
  const [path] = useLocation();
  const { data } = useHosts();
  const page = path.replace(/\/+$/, "").split("/").pop() ?? "";
  const id = selectHost(page, host.id, lastHost(), data?.map((h) => h.id));
  const summary = data?.find((h) => h.id === id);
  return { id, label: summary?.label ?? id, summary };
}

/** Called once by the shell: remembers the host of every host page. */
export function useRememberHost(page: string): void {
  const { id } = useHost();
  const fleet = isFleetPage(page);
  useEffect(() => {
    if (fleet) return;
    try { window.sessionStorage.setItem(storageKey(), id); } catch { /* storage blocked: not remembered */ }
  }, [fleet, id]);
}
