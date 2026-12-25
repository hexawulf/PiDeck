// Admin panels under the host tiles: agent compatibility, alert policies, inventory drift.
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatLastSeen } from "@/hosts/host-path";
import { isAway } from "@/hosts/fleet-view";
import { cn } from "@/lib/utils";
import { alertPolicyClientSchema, fetchJson, inventoryClientSchema, type AlertPolicyForm, type HostTile } from "@/hosts/overview";

export function CapabilityDiagnostics({ hosts }: { hosts: HostTile[] }) {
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
              {isAway(h) ? (
                <p className="mt-2 text-xs text-pi-text-muted">Switched off. That is normal for a workstation.</p>
              ) : h.status !== "online" ? (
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

export function AlertPolicyEditor() {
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

export function InventoryDrift() {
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

