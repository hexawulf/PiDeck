import { useState } from "react";
import { cn } from "@/lib/utils";
import { filterAndSortHosts, hostNeedsAttention, hostsHomePreferenceEnabled, sampleIsStale, setHostsHomePreference, type FleetFilter } from "@/hosts/fleet-view";
import { useOverview } from "@/hosts/overview";
import { serviceChip, Stat, Tile } from "@/components/hosts-overview/tile";
import { AlertPolicyEditor, CapabilityDiagnostics, InventoryDrift } from "@/components/hosts-overview/panels";

export { serviceChip } from "@/components/hosts-overview/tile";

// The All hosts overview (docs/plans/multi-host-h2.md › UI): one tile per
// host from GET /api/overview (one request; the hub's sampler numbers).
// Its own chunk (lazy in app-shell.tsx).

export default function HostsOverview() {
  const q = useOverview();
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [sortBy, setSortBy] = useState<"attention" | "name" | "cpu" | "temp">("attention");
  const [hostsHome, setHostsHome] = useState(hostsHomePreferenceEnabled);
  if (q.isPending) return <p className="text-sm text-pi-text-muted">Loading hosts…</p>;
  if (q.isError) return <p className="text-sm text-pi-text-muted" role="alert">Couldn't load the overview: {q.error.message}</p>;
  const hubVersion = q.data.hosts.find((h) => h.local)?.version ?? null;
  const rows = q.data.hosts.map((h) => {
    const chip = serviceChip(h.servicesSummary);
    const stale = h.status === "online" && sampleIsStale(h.sample?.at, q.data.generatedAt);
    const quiet = !!h.quietUntil && Date.parse(h.quietUntil) > Date.parse(q.data.generatedAt);
    const attention = hostNeedsAttention({ status: h.status, alertCount: quiet ? 0 : h.alerts.length, sampleStale: stale || (h.status === "online" && !h.sample), servicesNeedAttention: !quiet && (chip?.tone === "warn" || chip?.tone === "fail") });
    return { h, attention, stale };
  });
  const baseOrdered = filterAndSortHosts(rows.map(({ h, attention }) => ({ ...h, attention })), filter);
  const ordered = sortBy === "attention"
    ? baseOrdered
    : [...baseOrdered].sort((a, b) => {
        if (sortBy === "name") return a.label.localeCompare(b.label);
        if (sortBy === "cpu") return (b.sample?.cpu ?? -1) - (a.sample?.cpu ?? -1);
        return (b.sample?.temperature ?? -1) - (a.sample?.temperature ?? -1);
      });
  const counts = {
    healthy: rows.filter(({ attention }) => !attention).length,
    attention: rows.filter(({ attention, h }) => attention && h.status !== "offline").length,
    offline: rows.filter(({ h }) => h.status === "offline").length,
  };
  const filters: { id: FleetFilter; label: string }[] = [{ id: "all", label: `All (${rows.length})` }, { id: "healthy", label: `Healthy (${counts.healthy})` }, { id: "attention", label: `Attention (${counts.attention})` }, { id: "offline", label: `Offline (${counts.offline})` }];
  return (
    <section aria-labelledby="hosts-title" className="space-y-5">
      <h1 id="hosts-title" className="text-lg font-semibold text-pi-text">All hosts</h1>
      <dl className="grid grid-cols-3 gap-3 rounded-xl border border-pi-border bg-pi-card p-4" data-testid="fleet-summary">
        <Stat label="Healthy" value={String(counts.healthy)} />
        <Stat label="Attention" value={String(counts.attention)} />
        <Stat label="Offline" value={String(counts.offline)} />
      </dl>
      <div className="flex flex-wrap items-center gap-2" aria-label="Filter hosts">
        {filters.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
            className={cn(
              "rounded-full border px-3 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
              filter === id ? "border-pi-accent bg-pi-accent text-pi-on-accent" : "border-pi-border bg-pi-card text-pi-text hover:bg-pi-card-hover",
            )}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-pi-text-muted">
            Sort
            <select
              aria-label="Sort hosts"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "attention" | "name" | "cpu" | "temp")}
              className="h-8 rounded-md border border-pi-border bg-pi-card px-2 text-xs text-pi-text"
              data-testid="hosts-sort"
            >
              <option value="attention">Attention first</option>
              <option value="name">Name (A–Z)</option>
              <option value="cpu">CPU (high–low)</option>
              <option value="temp">Temperature (high–low)</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-pi-text">
            <input type="checkbox" checked={hostsHome} onChange={(e) => { setHostsHome(e.target.checked); setHostsHomePreference(e.target.checked); }} className="accent-pi-accent" />
            Start on All hosts
          </label>
        </div>
      </div>

      {/* Host tiles appear first (above fleet admin panels) so status is visible above the fold. */}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="hosts-overview">
        {ordered.map(({ id }) => {
          const row = rows.find(({ h }) => h.id === id)!;
          return <Tile key={id} h={row.h} hubVersion={hubVersion} generatedAt={q.data.generatedAt} />;
        })}
      </ul>
      <p className="text-xs text-pi-text-muted">
        Numbers are the hub's one-minute samples; history is kept {q.data.historyHours} h (hourly rollups up to 90 d).
      </p>

      <AlertPolicyEditor />
      <InventoryDrift />
      <CapabilityDiagnostics hosts={q.data.hosts} />
    </section>
  );
}

