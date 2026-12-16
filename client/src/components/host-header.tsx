// 4.0 slim host header: one strip above the dashboard grid with the host's
// name, its shared tileState() badge, OS, uptime and sample age — and a
// "Problems on this host" strip that renders only when there are problems.
import { Link } from "wouter";
import { AlertTriangle } from "lucide-react";
import { useHost, useHostSummary } from "@/hosts/HostProvider";
import { useOverview } from "@/hosts/overview";
import { useSystemInfo } from "@/hooks/use-system-info";
import { tileState } from "@/hosts/fleet-view";
import { StateBadge } from "@/components/status";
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
  alerts: readonly { resolvedAt: string | null; suppressed?: boolean | undefined; message: string }[];
  sample: { at: string } | null;
  servicesSummary?: { failed: string[]; down: string[] } | null | undefined;
  quietUntil?: string | null | undefined;
} | undefined, generatedAt: string): string[] {
  if (!tile) return [];
  const problems: string[] = [];
  if (tile.status === "offline") problems.push("offline (no answer from the agent)");
  if (tile.status === "auth-error") problems.push("authentication failed — check the agent token");
  const quiet = !!tile.quietUntil && Date.parse(tile.quietUntil) > Date.parse(generatedAt);
  if (!quiet) {
    for (const a of tile.alerts) if (!a.resolvedAt && !a.suppressed) problems.push(a.message);
  }
  if (!quiet && tile.servicesSummary) {
    for (const f of tile.servicesSummary.failed) problems.push(`service failed: ${f}`);
    for (const d of tile.servicesSummary.down) problems.push(`service down: ${d}`);
  }
  if (tile.status === "online" && !tile.sample) problems.push("no sample yet");
  return problems;
}

export function HostHeader() {
  const host = useHost();
  const summary = useHostSummary(host.id);
  const overview = useOverview();
  const systemInfo = useSystemInfo();
  const genAt = overview.data?.generatedAt ?? new Date(0).toISOString();
  const tile = overview.data?.hosts.find((h) => h.id === host.id);
  const state = tile
    ? tileState(tile, genAt)
    : summary?.status === "offline" || summary?.status === "auth-error"
      ? "offline"
      : "healthy";
  const problems = hostProblems(tile, genAt);
  const os = systemInfo.data?.os ?? summary?.platform?.os ?? undefined;
  const sampleAge = tile?.sample ? ageText(tile.sample.at, genAt) : null;

  const loading = !summary && !tile;
  return (
    <div className="space-y-2" data-testid="host-header">
      {/* the row keeps its height while data loads (skeleton placeholder), so the
          grid below does not shift when the real values arrive */}
      <div className="flex h-7 flex-wrap items-center gap-x-3 gap-y-1 overflow-hidden" aria-busy={loading || undefined}>
        {loading && <span className="h-5 w-40 animate-pulse rounded bg-pi-card-hover" aria-hidden data-testid="host-header-skeleton" />}
        <h2 className="text-base font-semibold text-pi-text" data-testid="host-header-name">
          {summary?.label ?? host.id}
        </h2>
        <StateBadge state={state} />
        {os && <span className="text-sm text-pi-text-muted">{os}</span>}
        {systemInfo.data?.uptime && (
          <span className="text-sm text-pi-text-muted" title={`Uptime: ${systemInfo.data.uptime}`}>
            Up {compactUptime(systemInfo.data.uptime)}
          </span>
        )}
        <span className="text-sm text-pi-text-muted" data-testid="host-header-sample">
          {tile?.sample ? `Sample ${sampleAge} old · ${hhmmss(tile.sample.at)}` : "No sample"}
        </span>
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
