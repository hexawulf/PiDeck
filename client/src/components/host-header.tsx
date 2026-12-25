// Slim host header: one strip at the top of every page of a host, with its
// name (the page's h1), its shared tileState() badge, OS, uptime and sample age — and a
// "Problems on this host" strip that renders only when there are problems.
import { Link } from "wouter";
import { AlertTriangle } from "lucide-react";
import { useHost, useHostSummary } from "@/hosts/HostProvider";
import { useOverview } from "@/hosts/overview";
import { useSystemInfo } from "@/hooks/use-system-info";
import { isAway, sampleIsStale, tileState, type HostState } from "@/hosts/fleet-view";
import { useNow } from "@/hooks/use-now";
import { StateBadge } from "@/components/status";
import { OfflineSince } from "@/components/offline-since";
import { compactUptime } from "@/lib/format";

/** "12 s", "3 min", "2 h" between two ISO timestamps. */
export function ageText(fromIso: string, toIso: string): string {
  const s = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}

/** 24-hour clock, e.g. 12:00:05. */
export function hhmmss(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Open (not quiet-suppressed) problems of one overview tile, as plain strings. */
export function hostProblems(tile: {
  status: string;
  workstation?: boolean | undefined;
  alerts: readonly { resolvedAt: string | null; suppressed?: boolean | undefined; type?: string; message: string }[];
  sample: { at: string } | null;
  servicesSummary?: { failed: string[]; down: string[] } | null | undefined;
  quietUntil?: string | null | undefined;
} | undefined, generatedAt: string): string[] {
  if (!tile || isAway(tile)) return []; // a workstation that is off has no problems
  const problems: string[] = [];
  const open = tile.alerts.filter((a) => !a.resolvedAt && !a.suppressed);
  const alerted = new Set(open.map((a) => a.type));
  // "x.service (user)" in the summary is the alert type "service:user:x.service"
  const hasAlert = (name: string) => alerted.has(name.endsWith(" (user)") ? `service:user:${name.slice(0, -7)}` : `service:${name}`);
  if (tile.status === "offline") problems.push("offline (no answer from the agent)");
  if (tile.status === "auth-error") problems.push("authentication failed — check the agent token");
  if (tile.status === "version-mismatch") problems.push("agent version does not match this hub: update the agent");
  const quiet = !!tile.quietUntil && Date.parse(tile.quietUntil) > Date.parse(generatedAt);
  if (!quiet) {
    for (const a of open) if (a.type !== "offline" || tile.status !== "offline") problems.push(a.message);
  }
  if (!quiet && tile.servicesSummary) {
    for (const f of tile.servicesSummary.failed) if (!hasAlert(f)) problems.push(`service failed: ${f}`);
    for (const d of tile.servicesSummary.down) if (!hasAlert(d)) problems.push(`service down: ${d}`);
  }
  if (tile.status === "online" && !tile.sample) problems.push("no sample yet");
  if (tile.status === "online" && tile.sample && sampleIsStale(tile.sample.at, generatedAt)) problems.push(`last sample is ${ageText(tile.sample.at, generatedAt)} old`);
  return problems;
}

/** Sample age on the hub's clock (generatedAt) plus the time since that answer arrived, so it keeps counting. */
function SampleAge({ at, generatedAt, receivedAt }: { at: string; generatedAt: string; receivedAt: number }) {
  const now = useNow();
  const asOf = new Date(Date.parse(generatedAt) + Math.max(0, now - receivedAt)).toISOString();
  return <>{`Sample ${ageText(at, asOf)} old · ${hhmmss(at)}`}</>;
}

/** Where a host page portals its actions to. */
export const HOST_ACTIONS_ID = "host-header-actions";

export function HostHeader() {
  const host = useHost();
  const summary = useHostSummary(host.id);
  const overview = useOverview();
  const systemInfo = useSystemInfo();
  const genAt = overview.data?.generatedAt ?? new Date(0).toISOString();
  const tile = overview.data?.hosts.find((h) => h.id === host.id);
  // Before the overview arrives only the host list is known: say nothing rather than "Healthy".
  const state: HostState | null = tile
    ? tileState(tile, genAt)
    : !summary || summary.status === "online"
      ? null
      : summary.status === "offline"
        ? isAway(summary) ? "away" : "offline"
        : "attention";
  const problems = hostProblems(tile, genAt);
  const os = systemInfo.data?.os ?? summary?.platform?.os ?? undefined;

  const loading = !summary && !tile;
  return (
    <div className="space-y-2" data-testid="host-header">
      {/* the row keeps its height while data loads (skeleton placeholder), so the
          grid below does not shift when the real values arrive */}
      <div className="flex items-start gap-3">
      <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 md:h-8 md:overflow-hidden" aria-busy={loading || undefined}>
        {loading && <span className="h-5 w-40 animate-pulse rounded bg-pi-card-hover" aria-hidden data-testid="host-header-skeleton" />}
        <h1 className="text-lg font-semibold text-pi-text" data-testid="host-header-name">
          {summary?.label ?? host.id}
        </h1>
        {state && <StateBadge state={state} />}
        {os && <span className="text-sm text-pi-text-muted">{os}</span>}
        {systemInfo.data?.uptime && (
          <span className="text-sm text-pi-text-muted" title={`Uptime: ${systemInfo.data.uptime}`}>
            Up {compactUptime(systemInfo.data.uptime)}
          </span>
        )}
        <span className="text-sm text-pi-text-muted" data-testid="host-header-sample">
          {tile && isAway(tile) ? <OfflineSince lastSeen={tile.lastSeen} /> : tile?.sample ? <SampleAge at={tile.sample.at} generatedAt={genAt} receivedAt={overview.dataUpdatedAt} /> : tile ? "No sample" : null}
        </span>
      </div>
      {/* the page's own actions (the dashboard's Edit layout), so they need no row of their own */}
      <div id={HOST_ACTIONS_ID} className="shrink-0" />
      </div>
      {problems.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-pi-warning bg-pi-warning-soft px-3 py-2 text-sm"
          role="status"
          data-testid="host-problems"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-pi-warning" aria-hidden />
          <span className="font-medium text-pi-text">Problems on this host:</span>
          <span className="text-pi-text">{problems.join(" · ")}</span>
          <Link href="/alerts" className="ml-auto font-medium text-pi-accent-text hover:underline">
            Alerts
          </Link>
        </div>
      )}
    </div>
  );
}
