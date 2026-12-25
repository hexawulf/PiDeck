import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { filterAndSortHosts, fleetViewMode, hostNeedsAttention, hostsHomePreferenceEnabled, isAway, sampleIsStale, setFleetViewMode, setHostsHomePreference, type FleetFilter, type FleetViewMode } from "@/hosts/fleet-view";
import { MD_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { HostsTable } from "@/components/hosts-overview/table";
import { useOverview } from "@/hosts/overview";
import { serviceChip, Stat, Tile } from "@/components/hosts-overview/tile";
import { AlertPolicyEditor, CapabilityDiagnostics, InventoryDrift } from "@/components/hosts-overview/panels";

export { serviceChip } from "@/components/hosts-overview/tile";

// The Fleet page (docs/plans/multi-host-h2.md › UI): one tile per
// host from GET /api/overview (one request; the hub's sampler numbers).
// Its own chunk (lazy in app-shell.tsx).

// Above this many hosts the tile list renders in batches while scrolling (S6):
// the first batch is in the initial paint, a sentinel reveals the next batch.
const TILE_BATCH = 30;

export default function HostsOverview() {
  const q = useOverview();
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [sortBy, setSortBy] = useState<"attention" | "name" | "cpu" | "temp">("attention");
  const [hostsHome, setHostsHome] = useState(hostsHomePreferenceEnabled);
  // 4.0: cards by default; the dense table is a remembered choice, offered only at ≥768 px
  const isWide = useMediaQuery(MD_QUERY);
  const [view, setView] = useState<FleetViewMode>(() => fleetViewMode());
  const chooseView = (m: FleetViewMode) => { setView(m); setFleetViewMode(m); };
  // Batch window keyed by filter and sort: a new choice starts
  // at the first batch without an effect (derived during render, no ref writes).
  const [batch, setBatch] = useState({ key: "", shown: TILE_BATCH });
  const sentinelRef = useRef<HTMLLIElement>(null);
  // All hooks above the early returns (React error #310 otherwise).
  const rows = useMemo(
    () =>
      (q.data?.hosts ?? []).map((h) => {
        const chip = serviceChip(h.servicesSummary);
        const stale = h.status === "online" && sampleIsStale(h.sample?.at, q.data?.generatedAt ?? "");
        const quiet = !!h.quietUntil && Date.parse(h.quietUntil) > Date.parse(q.data?.generatedAt ?? "");
        const attention = hostNeedsAttention({ status: h.status, workstation: h.workstation, alertCount: quiet ? 0 : h.alerts.length, sampleStale: stale || (h.status === "online" && !h.sample), servicesNeedAttention: !quiet && (chip?.tone === "warn" || chip?.tone === "fail") });
        return { h, attention, stale };
      }),
    [q.data],
  );
  const ordered = useMemo(() => {
    const base = filterAndSortHosts(rows.map(({ h, attention }) => ({ ...h, attention })), filter);
    if (sortBy === "attention") return base;
    return [...base].sort((a, b) => {
      if (sortBy === "name") return a.label.localeCompare(b.label);
      if (sortBy === "cpu") return (b.sample?.cpu ?? -1) - (a.sample?.cpu ?? -1);
      return (b.sample?.temperature ?? -1) - (a.sample?.temperature ?? -1);
    });
  }, [rows, filter, sortBy]);
  // Not keyed by length: a poll that adds or drops a host must not collapse an expanded list.
  const listKey = `${filter}|${sortBy}`;
  const shown = batch.key === listKey ? batch.shown : TILE_BATCH;
  const byId = useMemo(() => new Map(rows.map((r) => [r.h.id, r])), [rows]);
  // Sentinel: reveal the next batch when it scrolls into view.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || shown >= ordered.length) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setBatch({ key: listKey, shown: Math.min(shown + TILE_BATCH, ordered.length) });
    });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, ordered.length, listKey]);
  if (q.isPending) return <p className="text-sm text-pi-text-muted">Loading hosts…</p>;
  if (q.isError) return <p className="text-sm text-pi-text-muted" role="alert">Couldn't load the overview: {q.error.message}</p>;
  const hubVersion = q.data.hosts.find((h) => h.local)?.version ?? null;
  const counts = {
    healthy: rows.filter(({ attention, h }) => !attention && !isAway(h)).length,
    attention: rows.filter(({ attention, h }) => attention && h.status !== "offline").length,
    offline: rows.filter(({ h }) => h.status === "offline" && !isAway(h)).length,
    away: rows.filter(({ h }) => isAway(h)).length,
  };
  const filters: { id: FleetFilter; label: string }[] = [{ id: "all", label: `All (${rows.length})` }, { id: "healthy", label: `Healthy (${counts.healthy})` }, { id: "attention", label: `Attention (${counts.attention})` }, { id: "offline", label: `Offline (${counts.offline})` }];
  // Only a fleet with workstations (PIDECK_WORKSTATIONS) has a fourth group.
  const hasWorkstations = rows.some(({ h }) => h.workstation);
  if (hasWorkstations) filters.push({ id: "away", label: `Off (${counts.away})` });
  return (
    <section aria-labelledby="hosts-title" className="space-y-5">
      <h1 id="hosts-title" className="text-lg font-semibold text-pi-text">Fleet</h1>
      <dl className={cn("grid gap-3 rounded-xl border border-pi-border bg-pi-card p-4", hasWorkstations ? "grid-cols-4" : "grid-cols-3")} data-testid="fleet-summary">
        <Stat label="Healthy" value={String(counts.healthy)} />
        <Stat label="Attention" value={String(counts.attention)} />
        <Stat label="Offline" value={String(counts.offline)} />
        {hasWorkstations && <Stat label="Off" value={String(counts.away)} />}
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
            Start on Fleet
          </label>
          {isWide && (
            <div className="inline-flex overflow-hidden rounded-md border border-pi-border" role="group" aria-label="Fleet view" data-testid="fleet-view-toggle">
              {(["cards", "table"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={view === m}
                  onClick={() => chooseView(m)}
                  data-testid={`fleet-view-${m}`}
                  className={cn(
                    "px-2.5 py-1 text-xs capitalize focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
                    view === m ? "bg-pi-accent font-medium text-pi-on-accent" : "bg-pi-card text-pi-text hover:bg-pi-card-hover",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Host tiles appear first (above fleet admin panels) so status is visible above the fold.
          4.0: cards are the default; the dense table is the remembered ≥768 px alternative.
          Both use the same problems-first ordering (offline → attention → healthy → switched-off workstations). */}
      {isWide && view === "table" ? (
        <HostsTable rows={ordered.map((o) => byId.get(o.id)!) as { h: (typeof rows)[number]["h"]; attention: boolean; stale: boolean }[]} generatedAt={q.data.generatedAt} />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="hosts-overview">
          {ordered.slice(0, shown).map(({ id }) => {
            const row = byId.get(id)!;
            return <Tile key={id} h={row.h} hubVersion={hubVersion} generatedAt={q.data.generatedAt} />;
          })}
          {shown < ordered.length && (
            <li ref={sentinelRef} aria-hidden className="flex items-center justify-center rounded-xl border border-dashed border-pi-border py-6 text-sm text-pi-text-muted" data-testid="hosts-sentinel">
              Showing {shown} of {ordered.length} — scroll for more
            </li>
          )}
        </ul>
      )}
      <p className="text-xs text-pi-text-muted">
        Numbers are the hub's one-minute samples; history is kept {q.data.historyHours} h (hourly rollups up to 90 d).
      </p>

      <AlertPolicyEditor />
      <InventoryDrift />
      <CapabilityDiagnostics hosts={q.data.hosts} />
    </section>
  );
}

