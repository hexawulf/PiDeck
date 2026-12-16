// The six mockup screens of /demo/styleguide, built from real components and the
// demo fleet (zero real /api requests). Shell and fleet home follow the A/B switch.
import { useMemo, useState } from "react";
import {
  Activity, AlertTriangle, Bell, Check, Clock, Cpu, FileText, HardDrive, LayoutGrid,
  MemoryStick, Search, Server, Settings, ShieldAlert, Thermometer, Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sparkline } from "@/components/widgets/Sparkline";
import { Stat, serviceChip } from "@/components/hosts-overview/tile";
import { useOverview } from "@/hosts/overview";
import { useAlerts, alertText } from "@/hooks/use-alerts";
import { useHostLogs } from "@/hooks/use-host-logs";
import { useSystemInfo, useHistory } from "@/hooks/use-system-info";
import { filterAndSortHosts, sampleIsStale, hostNeedsAttention, type FleetFilter } from "@/hosts/fleet-view";
import { formatLastSeen } from "@/hosts/host-path";
import { cn } from "@/lib/utils";
import { Card, Chip, MiniChart, StatusPill, hostState } from "./parts";
import type { DirectionId } from "./tokens";

export function ShellMock({ dir }: { dir: DirectionId }) {
  const overview = useOverview();
  const hosts = overview.data?.hosts ?? [];
  const nav = [
    { icon: LayoutGrid, label: "Fleet" }, { icon: Bell, label: "Alerts" }, { icon: FileText, label: "Logs" },
    { icon: Clock, label: "Cron" }, { icon: Settings, label: "Settings" },
  ];
  return (
    <div className="flex min-h-[420px] text-sm">
      <aside className="flex w-52 shrink-0 flex-col border-r border-pi-border bg-pi-card p-3">
        <div className="mb-4 flex items-center gap-2 px-1">
          <span className="flex h-8 w-8 items-center justify-center rounded-[calc(var(--radius)/1.5)] bg-pi-brand">
            <Server className="h-4 w-4 text-pi-on-accent" aria-hidden />
          </span>
          <span className="font-bold">PiDeck</span>
        </div>
        <nav aria-label="Sections" className="space-y-0.5">
          {nav.map(({ icon: Icon, label }) => {
            const active = label === "Fleet";
            if (dir === "b") {
              // B: icon chip + filled active pill
              return (
                <span
                  key={label}
                  className={cn(
                    "flex items-center gap-2 rounded-full px-2.5 py-1.5",
                    active ? "bg-pi-accent font-medium text-pi-on-accent" : "text-pi-text-muted",
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden />
                  {label}
                </span>
              );
            }
            // A: text item, active = left hairline accent bar
            return (
              <span
                key={label}
                className={cn(
                  "flex items-center gap-2 rounded-[calc(var(--radius)/1.5)] px-2.5 py-1.5 text-pi-text-muted",
                  active && "bg-pi-darker font-medium text-pi-text [box-shadow:inset_2px_0_0_var(--pi-accent)]",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </span>
            );
          })}
        </nav>
        <p className="mt-4 mb-1 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-pi-text-muted">Hosts</p>
        <ul className="space-y-0.5">
          {hosts.map((h) => (
            <li key={h.id} className="flex items-center gap-2 rounded-[calc(var(--radius)/1.5)] px-2.5 py-1.5 text-pi-text">
              <span className={cn("h-2 w-2 rounded-full", h.status === "online" ? "bg-pi-success" : "bg-pi-error")} aria-hidden />
              <span className="truncate">{h.label}</span>
              {h.alerts.length > 0 && <span className="ml-auto text-xs text-pi-error">{h.alerts.length}</span>}
            </li>
          ))}
        </ul>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex h-12 items-center gap-2 border-b border-pi-border bg-pi-card px-4">
          <span className="flex h-8 flex-1 items-center gap-2 rounded-[calc(var(--radius)/1.5)] border border-pi-border bg-pi-darker px-3 text-xs text-pi-text-muted">
            <Search className="h-3.5 w-3.5" aria-hidden /> Search or command… <kbd className="ml-auto text-[10px]">Ctrl K</kbd>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-pi-success-soft px-2 py-0.5 text-xs text-pi-success">
            <span className="h-1.5 w-1.5 rounded-full bg-pi-success" aria-hidden /> live
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-[calc(var(--radius)/1.5)] border border-pi-border text-pi-text-muted">
            <Zap className="h-4 w-4" aria-hidden />
          </span>
        </div>
        <div className="space-y-4 p-4">
          <h3 className="text-base font-semibold">Fleet</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <dl className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-3 text-pi-text [box-shadow:var(--sg-elevation)]"><Stat label="Healthy" value="2" /></dl>
            <dl className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-3 text-pi-text [box-shadow:var(--sg-elevation)]"><Stat label="Attention" value="2" /></dl>
            <dl className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-3 text-pi-text [box-shadow:var(--sg-elevation)]"><Stat label="Offline" value="0" /></dl>
          </div>
          <Card className="p-3">
            <p className="text-xs text-pi-text-muted">Content region — direction tokens only; the chrome above is the G2 shell mockup.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function FleetHomeMock({ dir }: { dir: DirectionId }) {
  const q = useOverview();
  const [filter, setFilter] = useState<FleetFilter>("all");
  const rows = useMemo(
    () =>
      (q.data?.hosts ?? []).map((h) => {
        const chip = serviceChip(h.servicesSummary);
        const stale = h.status === "online" && sampleIsStale(h.sample?.at, q.data?.generatedAt ?? "");
        const attention = hostNeedsAttention({
          status: h.status, alertCount: h.alerts.length, sampleStale: stale || (h.status === "online" && !h.sample),
          servicesNeedAttention: chip?.tone === "warn" || chip?.tone === "fail",
        });
        return { h, attention, chip };
      }),
    [q.data],
  );
  const ordered = useMemo(() => filterAndSortHosts(rows.map((r) => ({ ...r.h, attention: r.attention })), filter), [rows, filter]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.h.id, r])), [rows]);
  const problems = rows.filter((r) => r.attention || r.h.status === "offline");
  if (q.isPending) return <p className="p-4 text-sm text-pi-text-muted">Loading demo fleet…</p>;
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-base font-semibold">Fleet</h3>
        {(["all", "healthy", "attention", "offline"] as FleetFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
              filter === f ? "border-pi-accent bg-pi-accent text-pi-on-accent" : "border-pi-border bg-pi-card text-pi-text",
            )}
          >
            {f}
          </button>
        ))}
      </div>

      {problems.length > 0 && (
        <Card className="border-pi-warning p-3" data-testid="sg-problems">
          <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-pi-warning">
            <AlertTriangle className="h-4 w-4" aria-hidden /> Needs attention ({problems.length})
          </h4>
          <ul className="space-y-1 text-xs text-pi-text">
            {problems.flatMap((p) =>
              p.h.alerts.map((a) => (
                <li key={`${p.h.id}-${a.id}`} className="flex items-center gap-2">
                  <span className="font-medium">{p.h.label}</span>
                  <span className="text-pi-text-muted">{alertText(a).slice(p.h.label.length + 2)}</span>
                </li>
              )),
            )}
            {problems.flatMap((p) => {
              if (!p.chip || (p.chip.tone !== "warn" && p.chip.tone !== "fail")) return [];
              return [
                <li key={`svc-${p.h.id}`} className="flex items-center gap-2">
                  <span className="font-medium">{p.h.label}</span>
                  <span className="text-pi-text-muted">Services: {p.chip.text}</span>
                </li>,
              ];
            })}
          </ul>
        </Card>
      )}

      {dir === "a" ? (
        <Card className="p-0 overflow-hidden" data-testid="sg-host-cards">
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-pi-border text-left text-xs text-pi-text-muted">
                <th className="px-3 py-2 font-medium">Host</th>
                <th className="px-2 py-2 font-medium">State</th>
                <th className="px-2 py-2 font-medium">CPU</th>
                <th className="px-2 py-2 font-medium">Temp</th>
                <th className="px-2 py-2 font-medium">RAM</th>
                <th className="px-2 py-2 font-medium">Disk</th>
                <th className="px-3 py-2 font-medium">Trend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pi-border">
              {ordered.map((h) => {
                const row = byId.get(h.id);
                if (!row) return null;
                const sm = h.sample;
                return (
                  <tr key={h.id} data-testid={`sg-host-${h.id}`}>
                    <td className="truncate px-3 py-2 font-medium">{h.label}{h.local && <span className="font-normal text-pi-text-muted"> · this hub</span>}</td>
                    <td className="px-2 py-2"><StatusPill state={hostState({ status: h.status, alerts: h.alerts, sample: h.sample }, q.data?.generatedAt ?? "")} /></td>
                    <td className="px-2 py-2 tabular-nums">{sm ? `${Math.round(sm.cpu ?? 0)}%` : "—"}</td>
                    <td className="px-2 py-2 tabular-nums">{sm?.temperature == null ? "—" : `${Math.round(sm.temperature)}°`}</td>
                    <td className="px-2 py-2 tabular-nums">{sm ? `${Math.round(sm.memory ?? 0)}%` : "—"}</td>
                    <td className="px-2 py-2 tabular-nums">{sm ? `${Math.round(sm.diskUsage ?? 0)}%` : "—"}</td>
                    <td className="px-3 py-2">
                      {h.cpuSparkline && h.cpuSparkline.length >= 2 && (
                        <div className="w-20"><Sparkline values={h.cpuSparkline} min={0} max={100} label={`1 hour CPU trend for ${h.label}`} /></div>
                      )}
                      {row.chip && <div className="mt-1"><Chip tone={row.chip.tone}>{row.chip.text}</Chip></div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ) : (
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="sg-host-cards">
        {ordered.map((h) => {
          const row = byId.get(h.id);
          if (!row) return null;
          const s = h.sample;
          return (
            <li key={h.id} className={cn("flex flex-col rounded-[var(--radius)] border border-pi-border bg-pi-card p-3 [box-shadow:var(--sg-elevation)]", h.status === "offline" && "border-dashed bg-pi-darker")} data-testid={`sg-host-${h.id}`}>
              <div className="mb-2 flex items-center gap-2">
                <StatusPill state={hostState({ status: h.status, alerts: h.alerts, sample: h.sample }, q.data?.generatedAt ?? "")} />
                <h4 className="min-w-0 flex-1 truncate font-semibold">{h.label}{h.local && <span className="font-normal text-pi-text-muted"> · this hub</span>}</h4>
              </div>
              {s && h.status === "online" ? (
                <>
                  <dl className="grid grid-cols-4 gap-1.5">
                    <Stat label="CPU" value={`${Math.round(s.cpu ?? 0)}%`} />
                    <Stat label="Temp" value={s.temperature === null ? "—" : `${Math.round(s.temperature)}°`} />
                    <Stat label="RAM" value={`${Math.round(s.memory ?? 0)}%`} />
                    <Stat label="Disk" value={`${Math.round(s.diskUsage ?? 0)}%`} />
                  </dl>
                  {h.cpuSparkline && h.cpuSparkline.length >= 2 && (
                    <div className="mt-2">
                      <Sparkline values={h.cpuSparkline} min={0} max={100} label={`1 hour CPU trend for ${h.label}`} />
                    </div>
                  )}
                  <p className="mt-2 text-[11px] text-pi-text-muted">{h.local ? "Sampled by the hub" : `Last seen ${formatLastSeen(h.lastSeen)}`}</p>
                </>
              ) : (
                <p className="text-xs text-pi-text-muted">{h.status === "offline" ? `Offline · last seen ${formatLastSeen(h.lastSeen)}` : "No sample yet"}</p>
              )}
              {row.chip && (
                <div className="mt-2">
                  <Chip tone={row.chip.tone}>{row.chip.text}</Chip>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      )}
    </div>
  );
}

export function HostOverviewMock() {
  const overview = useOverview();
  const systemInfo = useSystemInfo();
  const history = useHistory();
  const host = overview.data?.hosts.find((h) => h.local) ?? overview.data?.hosts[0];
  const s = host?.sample;
  const rows = history.data ?? [];
  const cpuSeries = rows.slice(-48).map((r) => r.cpuUsage ?? 0);
  const memSeries = rows.slice(-48).map((r) => r.memoryUsage ?? 0);
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-semibold">{host?.label ?? "hub"}</h3>
        <StatusPill state={host ? hostState({ status: host.status, alerts: host.alerts, sample: host.sample }, overview.data?.generatedAt ?? "") : "healthy"} />
        <span className="text-xs text-pi-text-muted">{systemInfo.data?.os ?? ""}</span>
        <span className="ml-auto text-xs text-pi-text-muted">sample {s ? formatLastSeen(s.at) : "—"}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { icon: Cpu, label: "CPU", value: s ? `${Math.round(s.cpu ?? 0)}%` : "—", series: cpuSeries, color: "var(--pi-chart-3)" },
          { icon: MemoryStick, label: "Memory", value: s ? `${Math.round(s.memory ?? 0)}%` : "—", series: memSeries, color: "var(--pi-chart-2)" },
          { icon: Thermometer, label: "Temperature", value: s?.temperature == null ? "—" : `${Math.round(s.temperature)}°C`, series: rows.slice(-48).map((r) => r.temperature ?? 0), color: "var(--pi-warning)" },
          { icon: HardDrive, label: "Disk", value: s ? `${Math.round(s.diskUsage ?? 0)}%` : "—", series: [] as number[], color: "var(--pi-chart-1)" },
        ].map(({ icon: Icon, label, value, series, color }) => (
          <Card key={label} className="p-3">
            <div className="mb-1 flex items-center gap-1.5 text-xs text-pi-text-muted">
              <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
            </div>
            <div className="text-2xl font-bold tabular-nums">{value}</div>
            {series.length >= 2 && <div className="mt-1"><MiniChart values={series} colorVar={color} label={`${label} trend`} /></div>}
          </Card>
        ))}
      </div>
      <Card className="p-3">
        <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Activity className="h-4 w-4" aria-hidden /> Last 24 h</h4>
        {cpuSeries.length >= 2 ? (
          <MiniChart values={cpuSeries} colorVar="var(--pi-chart-3)" label="CPU usage, last 24 hours" />
        ) : (
          <p className="text-xs text-pi-text-muted">History loads from the demo fleet…</p>
        )}
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="p-3">
          <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><HardDrive className="h-4 w-4" aria-hidden /> Disks</h4>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between"><dt className="text-pi-text-muted">/</dt><dd className="tabular-nums">{s ? `${Math.round(s.diskUsage ?? 0)}% used` : "—"}</dd></div>
            <div className="flex justify-between"><dt className="text-pi-text-muted">RAM</dt><dd className="tabular-nums">{s ? `${Math.round(s.memory ?? 0)}%` : "—"}</dd></div>
          </dl>
        </Card>
        <Card className="p-3">
          <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><ShieldAlert className="h-4 w-4" aria-hidden /> Problems on this host</h4>
          {host && host.alerts.length > 0 ? (
            <ul className="space-y-1 text-xs">
              {host.alerts.map((a) => <li key={a.id} className="text-pi-text">{alertText(a)}</li>)}
            </ul>
          ) : (
            <p className="text-xs text-pi-text-muted">None — all checks green.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

export function AlertsMock() {
  const { data: alerts } = useAlerts();
  const open = (alerts ?? []).filter((a) => !a.resolvedAt);
  const recent = (alerts ?? []).filter((a) => a.resolvedAt).slice(0, 3);
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <h3 className="text-base font-semibold">Alerts</h3>
        <Chip tone={open.length ? "fail" : "ok"}>{open.length} open</Chip>
      </div>
      <Card className="p-3">
        <h4 className="mb-2 text-sm font-semibold">Open</h4>
        {open.length === 0 ? (
          <p className="text-xs text-pi-text-muted">No open alerts. Quiet hours and policy below.</p>
        ) : (
          <ul className="space-y-1.5" data-testid="sg-open-alerts">
            {open.map((a) => (
              <li key={a.id} className="flex items-center gap-2 text-xs">
                <Chip tone={a.severity === "critical" ? "fail" : "warn"}>{a.severity}</Chip>
                <span className="text-pi-text">{alertText(a)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="p-3">
        <h4 className="mb-2 text-sm font-semibold">Recent</h4>
        <ul className="space-y-1.5">
          {recent.map((a) => (
            <li key={a.id} className="flex items-center gap-2 text-xs text-pi-text-muted">
              <Chip tone="ok"><Check className="h-3 w-3" aria-hidden /> resolved</Chip>
              <span>{alertText(a)}</span>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="p-3">
        <h4 className="mb-2 text-sm font-semibold">Policy</h4>
        <div className="grid max-w-md grid-cols-2 gap-2">
          <label className="text-xs text-pi-text-muted">Temperature opens above (°C)<Input defaultValue="70" inputMode="numeric" aria-label="Temperature opens above" /></label>
          <label className="text-xs text-pi-text-muted">Disk opens above (%)<Input defaultValue="90" inputMode="numeric" aria-label="Disk opens above" /></label>
        </div>
        <Button size="sm" className="mt-3">Save policy</Button>
      </Card>
    </div>
  );
}

export function LogsMock() {
  const logs = useHostLogs();
  const list = logs.data ?? [];
  return (
    <div className="grid min-h-[320px] lg:grid-cols-[280px_1fr]">
      <div className="border-b border-pi-border bg-pi-card p-3 lg:border-b-0 lg:border-r">
        <h3 className="mb-2 text-sm font-semibold">Logs ({list.length})</h3>
        <Input placeholder="Search logs…" aria-label="Search logs" className="mb-2 h-8 text-xs" />
        <ul className="space-y-0.5 text-xs">
          {list.slice(0, 8).map((l) => (
            <li key={l.id} className="truncate rounded-[calc(var(--radius)/1.5)] px-2 py-1 text-pi-text hover:bg-pi-card-hover" data-testid={`sg-log-${l.id}`}>
              {l.name}
            </li>
          ))}
        </ul>
      </div>
      <div className="bg-pi-terminal-bg p-3 font-mono text-[11px] leading-relaxed text-pi-terminal-text" data-testid="sg-terminal">
        <p className="text-pi-terminal-muted"># journal · media-sync.service · last 50 lines (synthetic)</p>
        <p>Jun 15 11:58:01 hub systemd[1]: media-sync.service: Main process exited, code=exited, status=1/FAILURE</p>
        <p>Jun 15 11:58:01 hub systemd[1]: media-sync.service: Failed with result &apos;exit-code&apos;.</p>
        <p className="text-pi-terminal-muted">Jun 15 11:58:02 hub systemd[1]: media-sync.service: Scheduled restart job, restart counter is at 5.</p>
      </div>
    </div>
  );
}
