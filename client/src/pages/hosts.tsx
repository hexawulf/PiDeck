import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "@shared/zod";
import { AlertTriangle } from "lucide-react";
import { apiRequest, getQueryFn, queryClient } from "@/lib/queryClient";
import { useRefetch } from "@/hooks/useRefetch";
import { alertSchema, alertText } from "@/hooks/use-alerts";
import { hostSummarySchema } from "@/hosts/HostProvider";
import { formatLastSeen, hostHref } from "@/hosts/host-path";
import { hostStatusText, needsAgentUpdate, StatusDot } from "@/components/host-switcher";
import { formatRate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Sparkline } from "@/components/widgets/Sparkline";
import { alertHref, filterAndSortHosts, hostNeedsAttention, hostsHomePreferenceEnabled, sampleIsStale, setHostsHomePreference, type FleetFilter } from "@/hosts/fleet-view";

// The All hosts overview (docs/plans/multi-host-h2.md › UI): one tile per
// host from GET /api/overview (one request; the hub's sampler numbers).
// Its own chunk (lazy in app-shell.tsx).

const num = z.number().nullable();
const alertPolicyClientSchema = z.object({
  temperatureThreshold: z.number().int(), temperatureResolveAt: z.number().int(), temperatureOpenSamples: z.number().int(),
  diskThreshold: z.number().int(), diskResolveAt: z.number().int(), diskOpenSamples: z.number().int(),
});
const inventoryClientSchema = z.object({
  retentionDays: z.number(),
  hosts: z.array(z.object({
    hostId: z.string(), current: z.object({
      capturedAt: z.string(), os: z.string().nullable(), kernel: z.string().nullable(), architecture: z.string().nullable(),
      version: z.string().nullable(), protocolVersion: z.number().nullable(), capabilities: z.object({ sample: z.boolean(), logs: z.boolean(), services: z.boolean(), paths: z.boolean() }),
      services: z.array(z.object({ unit: z.string(), user: z.boolean(), listed: z.boolean() })).nullable(),
      dockerCount: z.number().nullable(), pm2Count: z.number().nullable(),
    }).nullable(), previousAt: z.string().nullable(), changedFields: z.array(z.string()),
  })),
});
type AlertPolicyForm = z.infer<typeof alertPolicyClientSchema>;
const overviewSchema = z.object({
  generatedAt: z.string(),
  historyHours: z.number(),
  hosts: z.array(
    hostSummarySchema.extend({
      sample: z.object({ at: z.string(), cpu: num, memory: num, temperature: num, diskUsage: num, rxKBs: num, txKBs: num }).nullable(),
      cpuSparkline: z.array(z.number()).optional(),
      alerts: z.array(alertSchema),
      quietUntil: z.string().nullable().optional(),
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
        className={cn(
          "block flex-1 p-4 transition-colors hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pi-accent",
          needsAgentUpdate(h) ? "border-pi-warning" : h.status === "auth-error" ? "border-pi-error" : "border-pi-border",
          h.status === "offline" ? "bg-pi-darker" : "bg-pi-card",
        )}
      >
        <div className="mb-3 flex items-center gap-2">
          <StatusDot host={h} hubVersion={hubVersion} />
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

      <div className="border-t border-pi-border bg-pi-darker/40 px-4 py-3 space-y-2">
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
        {h.quietUntil && <p className="text-xs text-pi-text-muted">Quiet until {new Date(h.quietUntil).toLocaleString()}</p>}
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

function AlertPolicyEditor() {
  const query = useQuery({ queryKey: ["/api/alert-policies"], queryFn: async (ctx) => alertPolicyClientSchema.parse(await fetchJson(ctx)) });
  const update = useMutation({
    mutationFn: async (value: AlertPolicyForm) => {
      const res = await apiRequest("PUT", "/api/alert-policies", value);
      return alertPolicyClientSchema.parse(await res.json());
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/alert-policies"] }),
  });
  if (query.isPending) return <p className="mb-5 text-sm text-pi-text-muted">Loading alert policies…</p>;
  if (query.isError) return <p className="mb-5 text-sm text-pi-error" role="alert">Couldn't load alert policies: {query.error.message}</p>;
  const fields: { key: keyof AlertPolicyForm; label: string; min: number; max: number }[] = [
    { key: "temperatureThreshold", label: "Temperature opens above (°C)", min: 30, max: 100 },
    { key: "temperatureResolveAt", label: "Temperature resolves at or below (°C)", min: 20, max: 99 },
    { key: "temperatureOpenSamples", label: "Hot samples to open", min: 1, max: 10 },
    { key: "diskThreshold", label: "Disk opens above (%)", min: 50, max: 99 },
    { key: "diskResolveAt", label: "Disk resolves at or below (%)", min: 0, max: 98 },
    { key: "diskOpenSamples", label: "High disk samples to open", min: 1, max: 10 },
  ];
  return (
    <form key={JSON.stringify(query.data)} className="mb-5 rounded-xl border border-pi-border bg-pi-card p-4" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const value = Object.fromEntries(fields.map(({ key }) => [key, Number(data.get(key))])) as AlertPolicyForm;
      update.mutate(value);
    }}>
      <h2 className="font-semibold text-pi-text">Alert policies</h2>
      <p className="mt-1 text-xs text-pi-text-muted">Resolve thresholds provide hysteresis. Defaults are 70/67 °C and 90/85% disk.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(({ key, label, min, max }) => <label key={key} className="grid gap-1 text-xs text-pi-text-muted">{label}<input name={key} type="number" min={min} max={max} required defaultValue={query.data[key]} className="rounded-md border border-pi-border bg-pi-dark px-2 py-1.5 text-sm text-pi-text" /></label>)}
      </div>
      <button type="submit" disabled={update.isPending} className="mt-3 rounded-md bg-pi-accent px-3 py-1.5 text-sm font-medium text-pi-on-accent hover:bg-pi-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent">{update.isPending ? "Saving…" : "Save alert policies"}</button>
      {update.isSuccess && <span className="ml-3 text-xs text-pi-success" role="status">Policies saved.</span>}
      {update.isError && <p className="mt-2 text-xs text-pi-error" role="alert">Couldn't save policies: {update.error.message}</p>}
    </form>
  );
}

function InventoryDrift() {
  const query = useQuery({ queryKey: ["/api/inventory"], queryFn: async (ctx) => inventoryClientSchema.parse(await fetchJson(ctx)), staleTime: 60_000 });
  return (
    <section className="mb-5 rounded-xl border border-pi-border bg-pi-card p-4" aria-labelledby="inventory-title" data-testid="fleet-inventory">
      <h2 id="inventory-title" className="font-semibold text-pi-text">Fleet inventory and drift</h2>
      <p className="mt-1 text-xs text-pi-text-muted">Changed snapshots are retained for {query.data?.retentionDays ?? 30} days. Docker and PM2 counts are unknown until a bounded sampler source is available.</p>
      {query.isPending ? <p className="mt-2 text-sm text-pi-text-muted">Loading inventory…</p> : query.isError ? <p role="alert" className="mt-2 text-sm text-pi-error">Couldn't load inventory: {query.error.message}</p> : query.data.hosts.length === 0 ? <p className="mt-2 text-sm text-pi-text-muted">No inventory snapshot yet. The sampler will capture one after its next successful host sample.</p> : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {query.data.hosts.map(({ hostId, current, previousAt, changedFields }) => current && (
            <li key={hostId} className="rounded-lg border border-pi-border p-3 text-sm" data-testid={`inventory-${hostId}`}>
              <h3 className="font-medium text-pi-text">{hostId}</h3>
              <p className="mt-1 text-xs text-pi-text-muted">Captured {formatLastSeen(current.capturedAt)} · {current.os ?? "OS unknown"} · {current.kernel ?? "kernel unknown"} · {current.architecture ?? "architecture unknown"}</p>
              <p className="mt-1 text-xs text-pi-text-muted">PiDeck {current.version ?? "unknown"} · protocol {current.protocolVersion ?? "legacy"} · Docker {current.dockerCount ?? "unknown"} · PM2 {current.pm2Count ?? "unknown"}</p>
              <p className="mt-2 text-xs text-pi-text">Services: {current.services === null ? "unknown" : current.services.length ? current.services.map((s) => s.unit).join(", ") : "none reported"}</p>
              <p className="mt-2 text-xs text-pi-text-muted">{previousAt ? changedFields.length ? `Changed since ${formatLastSeen(previousAt)}: ${changedFields.join(", ")}` : `No drift since ${formatLastSeen(previousAt)}` : "Baseline snapshot; waiting for the next change or interval."}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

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
