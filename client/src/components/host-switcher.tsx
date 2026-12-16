import { cn } from "@/lib/utils";
import type { HostSummary } from "@/hosts/HostProvider";
import { formatLastSeen, remoteTabs } from "@/hosts/host-path";

/** `g h` and the palette open the host list through this window event. */
export const OPEN_HOST_SWITCHER = "pideck:open-host-switcher";
const DOT: Record<HostSummary["status"], string> = {
  online: "bg-pi-success",
  offline: "bg-pi-text-muted",
  "auth-error": "bg-pi-error",
  "version-mismatch": "bg-pi-warning",
};

/** Online, but an agent < 2.5: the hub can't record its history (amber). */
export const needsAgentUpdate = (h: Pick<HostSummary, "status" | "history">) => h.status === "online" && h.history === "unsupported";

/** Screen-reader and tooltip text for a host's status. */
export function hostStatusText(h: HostSummary, hubVersion?: string | null): string {
  switch (h.status) {
    case "online":
      return needsAgentUpdate(h) ? "online — update the agent for history" : "online";
    case "offline":
      return `offline, last seen ${formatLastSeen(h.lastSeen)}`;
    case "auth-error":
      return "can't authenticate — check its token";
    case "version-mismatch":
      return `version mismatch — update the agent (agent ${h.version ?? "?"}${hubVersion ? `, hub ${hubVersion}` : ""})`;
  }
}

export function StatusDot({ host, hubVersion }: { host: HostSummary; hubVersion?: string | null | undefined }) {
  return (
    <span
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", needsAgentUpdate(host) ? "bg-pi-warning" : DOT[host.status])}
      title={hostStatusText(host, hubVersion)}
      aria-hidden
      data-status={host.status}
      data-history={host.history}
    />
  );
}

/** The tab to open on another host: the same tab when it has it, else its dashboard (also from /hosts). */
export function tabOnHost(currentTab: string, hostId: string, hasLogs = false): string {
  if (currentTab === "hosts") return "dashboard";
  return hostId === "local" || remoteTabs(hasLogs).includes(currentTab) ? currentTab : "dashboard";
}
