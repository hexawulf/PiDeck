// 4.0 dense fleet table (the remembered alternative to cards at ≥768 px):
// one row per host, problems first (same ordering as the cards), state from
// the shared tileState(). Row click-through goes to the host's dashboard.
import { Link } from "wouter";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { hostHref, formatLastSeen } from "@/hosts/host-path";
import { isAway, tileState } from "@/hosts/fleet-view";
import { StateIcon } from "@/components/status";
import { OfflineSince } from "@/components/offline-since";
import { serviceChip } from "@/components/hosts-overview/tile";
import { formatRate } from "@/lib/format";
import { pct, type HostTile } from "@/hosts/overview";

export function HostsTable({ rows, generatedAt }: { rows: { h: HostTile; attention: boolean; stale: boolean }[]; generatedAt: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-pi-border bg-pi-card" data-testid="hosts-table-wrap">
      <table className="w-full text-left text-sm" data-testid="hosts-table">
        <thead>
          <tr className="border-b border-pi-border text-xs uppercase tracking-wide text-pi-text-muted">
            <th scope="col" className="px-3 py-2">Host</th>
            <th scope="col" className="px-3 py-2">State</th>
            <th scope="col" className="px-3 py-2 text-right">CPU</th>
            <th scope="col" className="px-3 py-2 text-right">RAM</th>
            <th scope="col" className="px-3 py-2 text-right">Temp</th>
            <th scope="col" className="px-3 py-2 text-right">Disk</th>
            <th scope="col" className="px-3 py-2 text-right">Net</th>
            <th scope="col" className="px-3 py-2">Alerts</th>
            <th scope="col" className="px-3 py-2">Last seen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ h, stale }) => {
            const s = h.sample;
            const state = tileState(h, generatedAt);
            const chip = serviceChip(h.servicesSummary);
            const openAlerts = h.alerts.filter((a) => !a.resolvedAt && !a.suppressed).length;
            return (
              <tr key={h.id} data-testid={`host-row-${h.id}`} data-status={h.status} className="border-b border-pi-border last:border-0 hover:bg-pi-card-hover">
                <td className="px-3 py-2">
                  <Link
                    href={hostHref(h.id, "dashboard")}
                    className="font-medium text-pi-text hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
                    data-testid={`host-row-link-${h.id}`}
                  >
                    {h.label}
                    {h.local && <span className="font-normal text-pi-text-muted"> · this hub</span>}
                  </Link>
                </td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <StateIcon state={state} />
                    <span className="text-xs text-pi-text-muted">{state === "away" ? "off" : state}</span>
                  </span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{s ? pct(s.cpu) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{s ? pct(s.memory) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{s?.temperature === null || s?.temperature === undefined ? "—" : `${Math.round(s.temperature)}°`}</td>
                <td className="px-3 py-2 text-right tabular-nums">{s ? pct(s.diskUsage) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums text-xs text-pi-text-muted">
                  {s && s.rxKBs !== null && s.txKBs !== null ? `↓${formatRate(s.rxKBs)} ↑${formatRate(s.txKBs)}` : "—"}
                </td>
                <td className="px-3 py-2">
                  {openAlerts > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-pi-error-soft px-2 py-0.5 text-xs" data-testid={`row-alerts-${h.id}`}>
                      <AlertTriangle className="h-3 w-3" aria-hidden />
                      {openAlerts}
                    </span>
                  ) : chip && (chip.tone === "warn" || chip.tone === "fail") ? (
                    <span className={cn("inline-block max-w-48 truncate rounded-full px-2 py-0.5 text-xs", chip.tone === "fail" ? "bg-pi-error-soft" : "bg-pi-warning-soft")} title={chip.text}>
                      {chip.text}
                    </span>
                  ) : (
                    <span className="text-xs text-pi-text-muted">—</span>
                  )}
                </td>
                <td className={cn("px-3 py-2 text-xs", stale ? "font-medium text-pi-warning" : "text-pi-text-muted")}>
                  {isAway(h) ? <OfflineSince lastSeen={h.lastSeen} /> : h.status === "offline" ? `offline · ${formatLastSeen(h.lastSeen)}` : h.local ? "sampled by the hub" : formatLastSeen(h.lastSeen)}
                  {stale && h.status === "online" ? " · stale" : ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
