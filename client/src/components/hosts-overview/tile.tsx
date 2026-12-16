// One host tile on the All hosts overview (status, sample stats, sparkline, actions).
import { useState } from "react";
import { Link } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { alertText } from "@/hooks/use-alerts";
import { hostHref, formatLastSeen } from "@/hosts/host-path";
import { hostStatusText, needsAgentUpdate } from "@/components/host-switcher";
import { StateIcon } from "@/components/status";
import { HostHeatmap } from "@/components/hosts-overview/heatmap";
import { formatRate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Sparkline } from "@/components/widgets/Sparkline";
import { alertHref, sampleIsStale, tileState } from "@/hosts/fleet-view";
import { pct, type HostTile } from "@/hosts/overview";

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-pi-text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-pi-text">{value}</dd>
    </div>
  );
}

type ServicesSummary = NonNullable<HostTile["servicesSummary"]>;
/** The services chip: "14/14 ok", "1 failed: pkgctl-HyperBackup-ED", "1 down: vnstat". null = nothing to show. */
export function serviceChip(sum: ServicesSummary | null | undefined): { text: string; tone: "ok" | "warn" | "fail" | "none" } | null {
  if (!sum) return null;
  const more = (xs: string[]) => (xs.length > 1 ? ` +${xs.length - 1}` : "");
  if (sum.failed.length) return { text: `${sum.failed.length} failed: ${sum.failed[0]}${more(sum.failed)}`, tone: "fail" };
  if (sum.down.length) return { text: `${sum.down.length} down: ${sum.down[0]}${more(sum.down)}`, tone: "warn" };
  if (sum.listed) return { text: `${sum.ok}/${sum.listed} ok`, tone: sum.ok === sum.listed ? "ok" : "warn" };
  return { text: "no services listed", tone: "none" };
}
const CHIP_TONE = { ok: "bg-pi-success-soft", warn: "bg-pi-warning-soft", fail: "bg-pi-error-soft", none: "bg-pi-card-hover" } as const;

export function Tile({ h, hubVersion, generatedAt }: { h: HostTile; hubVersion: string | null; generatedAt: string }) {
  const [includeLogs, setIncludeLogs] = useState(false);
  const reachable = h.status === "online";
  const s = h.sample;
  const alerts = h.alerts;
  const chip = serviceChip(h.servicesSummary);
  const stale = reachable && sampleIsStale(s?.at, generatedAt);
  const quietMutation = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/quiet-windows", { hostId: h.id, durationMinutes: 60 }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/overview"] }),
  });
  const diagnosticMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/diagnostics/bundle", { hostId: h.id, includeLogs, lines: 50, hours: 24 });
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pideck-diagnostic-${h.id}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  return (
    <li
      className={cn(
        "flex flex-col rounded-xl border text-pi-text overflow-hidden",
        needsAgentUpdate(h) ? "border-pi-warning" : h.status === "auth-error" ? "border-pi-error" : "border-pi-border",
        h.status === "offline" ? "border-dashed bg-pi-darker" : "bg-pi-card",
      )}
    >
      <Link
        href={hostHref(h.id, "dashboard")}
        data-testid={`host-tile-${h.id}`}
        data-status={h.status}
        data-history={h.history}
        className={cn(
          "block flex-1 p-4 transition-colors hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pi-accent",
          needsAgentUpdate(h) ? "border-pi-warning" : h.status === "auth-error" ? "border-pi-error" : "border-pi-border",
          h.status === "offline" ? "bg-pi-darker" : "bg-pi-card",
        )}
      >
        <div className="mb-3 flex items-center gap-2">
          {/* one shared tileState() decides the state here, in the table and in the sidebar */}
          <StateIcon state={tileState(h, generatedAt)} />
          <h2 className="min-w-0 flex-1 truncate font-semibold">
            {h.label}
            {h.local && <span className="font-normal text-pi-text-muted"> · this hub</span>}
          </h2>
          {h.fixture && (
            <span className="rounded-full border border-pi-border bg-pi-darker px-2 py-0.5 text-[11px] font-medium text-pi-text-muted" data-testid="synthetic-badge">
              synthetic
            </span>
          )}
          {alerts.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-pi-error-soft px-2 py-0.5 text-xs text-pi-text" data-testid="tile-alerts">
              <AlertTriangle className="h-3 w-3" aria-hidden />
              {alerts.length} {alerts.length === 1 ? "alert" : "alerts"}
            </span>
          )}
        </div>
        <p className={cn("mb-3 text-xs", needsAgentUpdate(h) ? "text-pi-text" : "text-pi-text-muted")} data-testid="tile-status">
          {hostStatusText(h, hubVersion)}
        </p>
        {s && reachable ? (
          <>
            <dl className="grid grid-cols-4 gap-2">
              <Stat label="CPU" value={pct(s.cpu)} />
              <Stat label="Temp" value={s.temperature === null ? "—" : `${Math.round(s.temperature)}°`} />
              <Stat label="RAM" value={pct(s.memory)} />
              <Stat label="Disk" value={pct(s.diskUsage)} />
            </dl>
            {h.cpuSparkline && h.cpuSparkline.length >= 2 && (
              <div className="mt-2.5">
                <Sparkline values={h.cpuSparkline} min={0} max={100} label={`1 hour CPU trend for ${h.label}`} />
              </div>
            )}
          </>
        ) : reachable ? (
          <p className="text-sm text-pi-text-muted">No sample yet</p>
        ) : null}
        {stale && <p className="mt-2 text-xs font-medium text-pi-warning" data-testid={`stale-sample-${h.id}`}>Sample is stale · sampled {formatLastSeen(s?.at ?? null)}</p>}
        {s && reachable && s.rxKBs !== null && s.txKBs !== null && (
          <p className="mt-2 text-xs text-pi-text-muted tabular-nums">↓ {formatRate(s.rxKBs)} · ↑ {formatRate(s.txKBs)}</p>
        )}
        {h.status !== "offline" && (
          <p className="mt-3 text-xs text-pi-text-muted">
            {h.local ? "Sampled by the hub" : `Last seen ${formatLastSeen(h.lastSeen)}`}
          </p>
        )}
      </Link>

      <div className="border-t border-pi-border px-4 py-3 space-y-2">
        {alerts.length > 0 && (
          <ul className="space-y-1 text-xs text-pi-text">
            {alerts.map((a) => (
              <li key={a.id}>
                <Link href={alertHref(h.id, a.type)} className="inline-flex rounded-sm hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent">
                  {h.quietUntil ? "Suppressed · " : ""}{alertText(a).slice(h.label.length + 2)}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {chip && (
          <Link
            href={hostHref(h.id, "apps")}
            data-testid={`services-chip-${h.id}`}
            data-tone={chip.tone}
            aria-label={`Services on ${h.label}: ${chip.text}`}
            className={cn(
              "block truncate rounded-full px-2.5 py-0.5 text-xs text-pi-text hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
              CHIP_TONE[chip.tone],
            )}
          >
            Services: {chip.text}
          </Link>
        )}
        {h.quietUntil && <p className="text-xs text-pi-text-muted">Quiet until {new Date(h.quietUntil).toLocaleString([], { hourCycle: "h23" })}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={quietMutation.isPending}
            onClick={() => quietMutation.mutate()}
            className="rounded-md border border-pi-border bg-pi-card px-2 py-1 text-xs text-pi-text hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
            data-testid={`quiet-host-${h.id}`}
          >
            {quietMutation.isPending ? "Starting quiet window…" : "Quiet alerts for 1 hour"}
          </button>
          <button
            type="button"
            disabled={diagnosticMutation.isPending}
            onClick={() => diagnosticMutation.mutate()}
            className="rounded-md border border-pi-border bg-pi-card px-2 py-1 text-xs text-pi-text hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
            data-testid={`diagnostic-host-${h.id}`}
          >
            {diagnosticMutation.isPending ? "Preparing bundle…" : "Download redacted diagnostic bundle"}
          </button>
        </div>
        <HostHeatmap hostId={h.id} label={h.label} />
        {h.capabilities?.logs && (
          <label className="inline-flex items-center gap-2 text-xs text-pi-text-muted">
            <input type="checkbox" checked={includeLogs} onChange={(e) => setIncludeLogs(e.target.checked)} />
            Include up to 50 redacted log lines
          </label>
        )}
        {quietMutation.isError && <p role="alert" className="text-xs text-pi-error">Couldn't start quiet window: {quietMutation.error.message}</p>}
        {diagnosticMutation.isError && <p role="alert" className="text-xs text-pi-error">Couldn't create bundle: {diagnosticMutation.error.message}</p>}
      </div>
    </li>
  );
}

