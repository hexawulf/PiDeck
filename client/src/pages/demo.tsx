import { useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, HardDrive, Server, ShieldCheck, Thermometer } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

type DemoHost = { id: string; name: string; status: "healthy" | "attention" | "offline"; cpu: number | null; memory: number | null; temperature: number | null; disk: number | null; alerts: string[]; services: { name: string; state: string }[] };
const SYNTHETIC_FLEET: DemoHost[] = [
  { id: "pi-hub", name: "pi-hub", status: "healthy", cpu: 18, memory: 34, temperature: 47, disk: 42, alerts: [], services: [{ name: "pideck.service", state: "active" }, { name: "postgresql.service", state: "active" }] },
  { id: "pi-media", name: "pi-media", status: "attention", cpu: 31, memory: 68, temperature: 72, disk: 93, alerts: ["Temperature above 70 °C", "Disk usage above 90%"], services: [{ name: "plex.service", state: "active" }, { name: "backup.service", state: "failed" }] },
  { id: "vps-edge", name: "vps-edge", status: "healthy", cpu: 7, memory: 22, temperature: null, disk: 51, alerts: [], services: [{ name: "caddy.service", state: "active" }] },
  { id: "nas", name: "nas", status: "offline", cpu: null, memory: null, temperature: null, disk: null, alerts: ["Host offline · last seen 4 minutes ago"], services: [] },
];
const statusText = { healthy: "Healthy", attention: "Needs attention", offline: "Offline" } as const;

function Metric({ label, value, icon: Icon }: { label: string; value: string; icon?: typeof Server }) {
  return <div className="rounded-lg border border-pi-border bg-pi-card p-3"><dt className="flex items-center gap-1 text-xs text-pi-text-muted">{Icon && <Icon className="h-3.5 w-3.5" aria-hidden />}{label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-pi-text">{value}</dd></div>;
}

/** Standalone fixture demo: deliberately contains no auth, API, host, or secret access. */
export default function Demo() {
  const [selectedId, setSelectedId] = useState("pi-media");
  const [tab, setTab] = useState<"Overview" | "Services">("Overview");
  const selected = SYNTHETIC_FLEET.find((host) => host.id === selectedId)!;
  const healthy = SYNTHETIC_FLEET.filter((host) => host.status === "healthy").length;
  const attention = SYNTHETIC_FLEET.filter((host) => host.status === "attention").length;
  const offline = SYNTHETIC_FLEET.filter((host) => host.status === "offline").length;

  return (
    <main className="min-h-screen bg-pi-dark text-pi-text">
      <header className="border-b border-pi-border bg-pi-darker">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2 text-sm text-pi-text hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden />Public landing page</Link>
          <div className="flex items-center gap-3"><ThemeToggle className="rounded-md border" /><Link href="/login" className="rounded-md bg-pi-accent px-3 py-2 text-sm font-semibold text-pi-on-accent hover:bg-pi-accent-hover">Sign in</Link></div>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-6 rounded-lg border border-pi-warning bg-pi-warning-soft p-4" role="status" data-testid="demo-banner">
          <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" aria-hidden />Synthetic demo · read-only</p>
          <p className="mt-1 text-sm text-pi-text-muted">All hosts and values on this page are fixtures. This page makes no API requests and cannot connect to a live fleet.</p>
        </div>
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-pi-accent-text">PiDeck interactive preview</p><h1 className="mt-1 text-2xl font-bold">Fleet overview</h1></div>
          <p className="text-xs text-pi-text-muted">Example fleet · sample time 12:04 UTC</p>
        </div>
        <dl className="mb-5 grid grid-cols-3 gap-3 rounded-xl border border-pi-border bg-pi-card p-4" data-testid="demo-summary">
          <Metric label="Healthy" value={String(healthy)} /><Metric label="Attention" value={String(attention)} /><Metric label="Offline" value={String(offline)} />
        </dl>
        <div className="grid gap-5 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.5fr)]">
          <section className="rounded-xl border border-pi-border bg-pi-card p-4" aria-labelledby="demo-hosts-title">
            <h2 id="demo-hosts-title" className="font-semibold">All hosts</h2>
            <ul className="mt-3 space-y-2">
              {SYNTHETIC_FLEET.map((host) => <li key={host.id}>
                <button type="button" aria-pressed={selectedId === host.id} onClick={() => setSelectedId(host.id)} className={cn("w-full rounded-lg border p-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent", selectedId === host.id ? "border-pi-accent bg-pi-card-hover" : "border-pi-border hover:bg-pi-card-hover")} data-testid={`demo-host-${host.id}`}>
                  <span className="flex items-center justify-between gap-2"><span className="font-medium">{host.name}</span><span className={cn("rounded-full px-2 py-0.5 text-xs", host.status === "healthy" ? "bg-pi-success-soft" : host.status === "offline" ? "bg-pi-card-hover" : "bg-pi-warning-soft")}>{statusText[host.status]}</span></span>
                  <span className="mt-1 block text-xs text-pi-text-muted">{host.alerts[0] ?? `${host.cpu}% CPU · ${host.temperature === null ? "agent" : `${host.temperature}°C`}`}</span>
                </button>
              </li>)}
            </ul>
          </section>
          <section className="rounded-xl border border-pi-border bg-pi-card p-4" aria-labelledby="demo-detail-title">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 id="demo-detail-title" className="text-lg font-semibold">{selected.name}</h2><p className="text-xs text-pi-text-muted">Synthetic host · {statusText[selected.status]}</p></div>
              <div className="flex gap-2" role="tablist" aria-label="Synthetic host details">
                {(["Overview", "Services"] as const).map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} className={cn("rounded-md px-3 py-1.5 text-sm", tab === name ? "bg-pi-accent text-pi-on-accent" : "border border-pi-border text-pi-text hover:bg-pi-card-hover")}>{name}</button>)}
              </div>
            </div>
            {tab === "Overview" ? <>
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Metric label="CPU" value={selected.cpu === null ? "—" : `${selected.cpu}%`} />
                <Metric label="Memory" value={selected.memory === null ? "—" : `${selected.memory}%`} />
                <Metric label="Temperature" value={selected.temperature === null ? "—" : `${selected.temperature}°C`} icon={Thermometer} />
                <Metric label="Disk" value={selected.disk === null ? "—" : `${selected.disk}%`} icon={HardDrive} />
              </dl>
              <div className="mt-4 rounded-lg border border-pi-border p-3"><h3 className="text-sm font-semibold">Open alerts</h3>{selected.alerts.length ? <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-pi-warning">{selected.alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p className="mt-2 text-sm text-pi-text-muted">No open alerts.</p>}</div>
            </> : <ul className="mt-4 space-y-2" data-testid="demo-services">
              {selected.services.length ? selected.services.map((service) => <li key={service.name} className="flex items-center justify-between rounded-lg border border-pi-border p-3 text-sm"><span>{service.name}</span><span className={service.state === "active" ? "text-pi-success" : "text-pi-error"}>{service.state}</span></li>) : <li className="text-sm text-pi-text-muted">No synthetic services for this host.</li>}
            </ul>}
          </section>
        </div>
        <p className="mt-5 text-center text-xs text-pi-text-muted">This demo is a static synthetic fixture. It has no connection to your browser's signed-in state, PiDeck API, agents, or secrets.</p>
      </div>
    </main>
  );
}
