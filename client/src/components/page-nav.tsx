// The page navigation in the header: every page, on every page. The sidebar picks
// the host, this picks the page. Dashboard, Apps and Logs open for the selected host
// (selected-host.ts); Cron is the hub's; Fleet, Alerts and Settings are fleet-wide.
// Phones show the host pages here and the fleet-wide ones in the bottom bar.
import { Link } from "wouter";
import { Activity, Bell, Clock, FileText, LayoutGrid, Server, Settings as SettingsIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAlerts } from "@/hooks/use-alerts";
import { hostHref } from "@/hosts/host-path";
import { useSelectedHost } from "@/hosts/selected-host";

/** Open alerts on every host: the same feed and the same number as the Alerts page. */
export function useOpenAlertCount(): number {
  return useAlerts().data?.filter((a) => !a.resolvedAt).length ?? 0;
}

export const alertsName = (open: number) => (open > 0 ? `Alerts, ${open} open` : undefined);

export function CountBadge({ count, active = false, className }: { count: number; active?: boolean; className?: string }) {
  if (count === 0) return null;
  return (
    <span
      aria-hidden
      data-testid="alerts-badge"
      className={cn(
        "min-w-5 rounded-full px-1.5 text-center text-xs font-semibold leading-5 tabular-nums",
        active ? "bg-pi-card text-pi-text" : "bg-pi-error-soft text-pi-error",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

type Item = { id: string; label: string; icon: React.ElementType; href: string | null; title?: string; name?: string | undefined; badge?: React.ReactNode };

export function PageNav({ current, phone = false }: { current: string; phone?: boolean }) {
  const host = useSelectedHost();
  const openAlerts = useOpenAlertCount();
  // no logs only once the hub has said so: while the host list loads the link stays
  const noLogs = host.summary !== undefined && !host.summary.local && !host.summary.logs;
  const hostPages: Item[] = [
    { id: "dashboard", label: "Dashboard", icon: Activity, href: hostHref(host.id, "dashboard"), title: `Dashboard of ${host.label}` },
    { id: "apps", label: "Apps", icon: LayoutGrid, href: hostHref(host.id, "apps"), title: `Apps on ${host.label}` },
    { id: "logs", label: "Logs", icon: FileText, href: noLogs ? null : hostHref(host.id, "logs"), title: noLogs ? `The agent on ${host.label} does not serve logs` : `Logs on ${host.label}` },
    { id: "cron", label: "Cron", icon: Clock, href: "/cron", title: "Cron jobs of the hub" },
  ];
  const fleetPages: Item[] = [
    { id: "hosts", label: "Fleet", icon: Server, href: "/hosts", title: "All hosts" },
    { id: "alerts", label: "Alerts", icon: Bell, href: "/alerts", name: alertsName(openAlerts), badge: <CountBadge count={openAlerts} active={current === "alerts"} /> },
    { id: "settings", label: "Settings", icon: SettingsIcon, href: "/settings" },
  ];
  const item = ({ id, label, icon: Icon, href, title, name, badge }: Item) => {
    const cls = cn("flex items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium", phone && "flex-1 px-1");
    const body = <>{!phone && <Icon className="hidden h-4 w-4 shrink-0 lg:block" aria-hidden />}{label}{badge}</>;
    return href === null ? (
      // greyed out, not gone: the navigation is the same on every page
      <span key={id} aria-disabled="true" title={title} data-testid={`nav-${id}-off`} className={cn(cls, "cursor-not-allowed text-pi-text-muted opacity-50")}>{body}</span>
    ) : (
      <Link
        key={id}
        href={href}
        title={title}
        aria-label={name}
        aria-current={current === id ? "page" : undefined}
        className={cn(cls, current === id ? "bg-pi-accent text-pi-on-accent" : "text-pi-text hover:bg-pi-card-hover")}
      >
        {body}
      </Link>
    );
  };
  if (phone) {
    return (
      <nav aria-label="Host pages" data-testid="host-tabs" className="mb-4 flex gap-1 rounded-[var(--radius)] border border-pi-border bg-pi-card p-1">
        {hostPages.map(item)}
      </nav>
    );
  }
  return (
    <nav aria-label="Sections" data-testid="section-tabs" className="-mx-1 flex items-center gap-1 pb-2">
      {hostPages.map(item)}
      <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-pi-border lg:mx-2" />
      {fleetPages.map(item)}
    </nav>
  );
}
