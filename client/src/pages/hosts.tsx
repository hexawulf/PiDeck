import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { z } from "@shared/zod";
import { AlertTriangle } from "lucide-react";
import { getQueryFn } from "@/lib/queryClient";
import { useRefetch } from "@/hooks/useRefetch";
import { alertSchema, alertText } from "@/hooks/use-alerts";
import { hostSummarySchema } from "@/hosts/HostProvider";
import { formatLastSeen, hostHref } from "@/hosts/host-path";
import { hostStatusText, needsAgentUpdate, StatusDot } from "@/components/host-switcher";
import { formatRate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { alertHref, filterAndSortHosts, hostNeedsAttention, hostsHomePreferenceEnabled, sampleIsStale, setHostsHomePreference, type FleetFilter } from "@/hosts/fleet-view";

// The All hosts overview (docs/plans/multi-host-h2.md › UI): one tile per
// host from GET /api/overview (one request; the hub's sampler numbers).
// Its own chunk (lazy in app-shell.tsx).

const num = z.number().nullable();
const overviewSchema = z.object({
  generatedAt: z.string(),
  historyHours: z.number(),
  hosts: z.array(
    hostSummarySchema.extend({
      sample: z.object({ at: z.string(), cpu: num, memory: num, temperature: num, diskUsage: num, rxKBs: num, txKBs: num }).nullable(),
      alerts: z.array(alertSchema),
      /** systemd units (2.8 hub): null = unknown (agent < 2.8, no systemd, not sampled yet). */
      servicesSummary: z.object({ listed: z.number(), ok: z.number(), failed: z.array(z.string()), down: z.array(z.string()) }).nullable().optional(),
    }),
  ),
});
type HostTile = z.infer<typeof overviewSchema>["hosts"][number];
const fetchJson = getQueryFn<unknown>({ on401: "throw" });

function useOverview() {
  const refetchInterval = useRefetch(15_000);
  return useQuery({
    queryKey: ["/api/overview"],
    queryFn: async (ctx) => overviewSchema.parse(await fetchJson(ctx)),
    refetchInterval,
  });
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v)}%`);

function Stat({ label, value }: { label: string; value: string }) {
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

function Tile({ h, hubVersion, generatedAt }: { h: HostTile; hubVersion: string | null; generatedAt: string }) {
  const reachable = h.status === "online";
  const s = h.sample;
  const alerts = h.alerts;
  const chip = serviceChip(h.servicesSummary);
  const stale = reachable && sampleIsStale(s?.at, generatedAt);
  return (
    <li className="relative">
      <Link
        href={hostHref(h.id, "dashboard")}
        data-testid={`host-tile-${h.id}`}
        data-status={h.status}
        className={cn(
          "block h-full rounded-xl border p-4 text-pi-text transition-colors hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
          needsAgentUpdate(h) ? "border-pi-warning" : h.status === "auth-error" ? "border-pi-error" : "border-pi-border",
          // Offline is grey, not an error; a darker surface keeps text contrast (no opacity).
          h.status === "offline" ? "border-dashed bg-pi-darker" : "bg-pi-card",
        )}
      >
        <div className="mb-3 flex items-center gap-2">
          <StatusDot host={h} hubVersion={hubVersion} />
          <h2 className="min-w-0 flex-1 truncate font-semibold">
            {h.label}
            {h.local && <span className="font-normal text-pi-text-muted"> · this hub</span>}
          </h2>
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
          <dl className="grid grid-cols-4 gap-2">
            <Stat label="CPU" value={pct(s.cpu)} />
            <Stat label="Temp" value={s.temperature === null ? "—" : `${Math.round(s.temperature)}°`} />
            <Stat label="RAM" value={pct(s.memory)} />
            <Stat label="Disk" value={pct(s.diskUsage)} />
          </dl>
        ) : reachable ? (
          <p className="text-sm text-pi-text-muted">No sample yet</p>
        ) : null}
        {stale && <p className="mt-2 text-xs font-medium text-pi-warning" data-testid={`stale-sample-${h.id}`}>Sample is stale · sampled {formatLastSeen(s?.at ?? null)}</p>}
        {s && reachable && s.rxKBs !== null && s.txKBs !== null && (
          <p className="mt-2 text-xs text-pi-text-muted tabular-nums">↓ {formatRate(s.rxKBs)} · ↑ {formatRate(s.txKBs)}</p>
        )}
        {/* Offline tiles already say "offline, last seen …" in their status line. */}
        {h.status !== "offline" && (
          <p className="mt-3 text-xs text-pi-text-muted">
            {h.local ? "Sampled by the hub" : `Last seen ${formatLastSeen(h.lastSeen)}`}
          </p>
        )}
      </Link>
      {alerts.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-pi-text">
          {alerts.map((a) => (
            <li key={a.id}><Link href={alertHref(h.id, a.type)} className="inline-flex rounded-sm hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent">{alertText(a).slice(h.label.length + 2)}</Link></li>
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
            "mt-3 block truncate rounded-full px-2 py-0.5 text-xs text-pi-text hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
            CHIP_TONE[chip.tone],
          )}
        >
          Services: {chip.text}
        </Link>
      )}
    </li>
  );
}

function CapabilityDiagnostics({ hosts }: { hosts: HostTile[] }) {
  const agents = hosts.filter((h) => !h.local);
  if (agents.length === 0) return null;
  return (
    <section aria-labelledby="agent-compatibility-title" className="mb-5 rounded-xl border border-pi-border bg-pi-card p-4">
      <h2 id="agent-compatibility-title" className="font-semibold text-pi-text">Agent compatibility</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {agents.map((h) => {
          const c = h.capabilities ?? { sample: h.history === "ok", logs: h.logs === true, services: h.services === true, paths: false };
          const missing = [!c.sample && "sample/history", !c.logs && "remote logs", !c.services && "service status", !c.paths && "capability paths"].filter(Boolean);
          return (
            <li key={h.id} className="rounded-lg border border-pi-border p-3 text-sm" data-testid={`agent-capabilities-${h.id}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <h3 className="font-medium text-pi-text">{h.label}</h3>
                <span className="text-xs text-pi-text-muted">Agent {h.version ?? "version unknown"} · protocol {h.protocolVersion == null ? "legacy/unspecified" : h.protocolVersion}</span>
              </div>
              <p className="mt-1 text-xs text-pi-text-muted">Last successful contact: {formatLastSeen(h.lastSeen)}</p>
              <ul className="mt-2 flex flex-wrap gap-2" aria-label={`Capabilities for ${h.label}`}>
                {(["sample", "logs", "services", "paths"] as const).map((name) => (
                  <li key={name} className={cn("rounded-full px-2 py-0.5 text-xs", c[name] ? "bg-pi-success-soft text-pi-text" : "bg-pi-warning-soft text-pi-text")}>
                    {name}: {c[name] ? "available" : "unavailable"}
                  </li>
                ))}
              </ul>
              {h.status !== "online" ? (
                <p className="mt-2 text-xs text-pi-warning">{h.status === "auth-error" ? "Check the configured agent token and restart the agent." : "Check network access and confirm the agent service is running."}</p>
              ) : missing.length > 0 ? (
                <p className="mt-2 text-xs text-pi-warning">Missing {missing.join(", ")}. Update the agent to enable these read-only capabilities.</p>
              ) : (
                <p className="mt-2 text-xs text-pi-success">All advertised read-only capabilities are available.</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function HostsOverview() {
  const q = useOverview();
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [hostsHome, setHostsHome] = useState(hostsHomePreferenceEnabled);
  if (q.isPending) return <p className="text-sm text-pi-text-muted">Loading hosts…</p>;
  if (q.isError) return <p className="text-sm text-pi-text-muted" role="alert">Couldn't load the overview: {q.error.message}</p>;
  const hubVersion = q.data.hosts.find((h) => h.local)?.version ?? null;
  const rows = q.data.hosts.map((h) => {
    const chip = serviceChip(h.servicesSummary);
    const stale = h.status === "online" && sampleIsStale(h.sample?.at, q.data.generatedAt);
    const attention = hostNeedsAttention({ status: h.status, alertCount: h.alerts.length, sampleStale: stale || (h.status === "online" && !h.sample), servicesNeedAttention: chip?.tone === "warn" || chip?.tone === "fail" });
    return { h, attention, stale };
  });
  const ordered = filterAndSortHosts(rows.map(({ h, attention }) => ({ ...h, attention })), filter);
  const counts = {
    healthy: rows.filter(({ attention }) => !attention).length,
    attention: rows.filter(({ attention, h }) => attention && h.status !== "offline").length,
    offline: rows.filter(({ h }) => h.status === "offline").length,
  };
  const filters: { id: FleetFilter; label: string }[] = [{ id: "all", label: `All (${rows.length})` }, { id: "healthy", label: `Healthy (${counts.healthy})` }, { id: "attention", label: `Attention (${counts.attention})` }, { id: "offline", label: `Offline (${counts.offline})` }];
  return (
    <section aria-labelledby="hosts-title">
      <h1 id="hosts-title" className="mb-4 text-lg font-semibold text-pi-text">All hosts</h1>
      <dl className="mb-4 grid grid-cols-3 gap-3 rounded-xl border border-pi-border bg-pi-card p-4" data-testid="fleet-summary">
        <Stat label="Healthy" value={String(counts.healthy)} />
        <Stat label="Attention" value={String(counts.attention)} />
        <Stat label="Offline" value={String(counts.offline)} />
      </dl>
      <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Filter hosts">
        {filters.map(({ id, label }) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={cn("rounded-full border px-3 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent", filter === id ? "border-pi-accent bg-pi-accent text-pi-on-accent" : "border-pi-border bg-pi-card text-pi-text hover:bg-pi-card-hover")}>{label}</button>)}
        <label className="ml-auto inline-flex items-center gap-2 text-sm text-pi-text">
          <input type="checkbox" checked={hostsHome} onChange={(e) => { setHostsHome(e.target.checked); setHostsHomePreference(e.target.checked); }} className="accent-pi-accent" />
          Start on All hosts
        </label>
      </div>
      <CapabilityDiagnostics hosts={q.data.hosts} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="hosts-overview">
        {ordered.map(({ id }) => {
          const row = rows.find(({ h }) => h.id === id)!;
          return <Tile key={id} h={row.h} hubVersion={hubVersion} generatedAt={q.data.generatedAt} />;
        })}
      </ul>
      <p className="mt-4 text-xs text-pi-text-muted">
        Numbers are the hub's one-minute samples; history is kept {q.data.historyHours} h.
      </p>
    </section>
  );
}
