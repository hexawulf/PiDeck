// /alerts (4.0 shell): open and recent alerts across the fleet, active quiet
// windows, and the alert policy; ?tab=history: all alerts of the last year. One /api/alerts?host=all feed (live channel
// topic "alerts"), the same data the toasts use.
import { lazy, Suspense, useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { Link, useSearch } from "wouter";
import { Bell, CheckCircle2 } from "lucide-react";
import { apiRequest, getQueryFn, queryClient } from "@/lib/queryClient";
import { useAllAlerts, alertText } from "@/hooks/use-alerts";
import { useLive } from "@/live/use-live";
import { useRefetch } from "@/hooks/useRefetch";
import { AlertPolicyEditor } from "@/components/hosts-overview/panels";
import { StateBadge } from "@/components/status";
import { tileState } from "@/hosts/fleet-view";
import { useOverview } from "@/hosts/overview";
import { formatClock } from "@/lib/format";
import { cn } from "@/lib/utils";

const AlertHistory = lazy(() => import("@/components/alert-history"));
const fetchJson = getQueryFn<unknown>({ on401: "throw" });
const quietWindowsSchema = z.array(z.object({ id: z.number(), hostId: z.nullable(z.string()), startsAt: z.string(), endsAt: z.string() }));

function useQuietWindows() {
  const interval = useRefetch(30_000);
  const live = useLive("local", "/api/quiet-windows", interval !== false);
  return useQuery({
    queryKey: ["/api/quiet-windows"],
    queryFn: async (ctx) => quietWindowsSchema.parse(await fetchJson(ctx)),
    refetchInterval: live ? false : interval,
  });
}

const TABS = [["", "Now"], ["history", "History"]] as const;

export default function AlertsPage() {
  const tab = new URLSearchParams(useSearch()).get("tab") === "history" ? "history" : "";
  const { data: alerts } = useAllAlerts();
  const overview = useOverview();
  const quiet = useQuietWindows();
  const endQuiet = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `/api/quiet-windows/${id}`),
    onSettled: () => Promise.all(["/api/quiet-windows", "/api/overview", "/api/alerts?host=all"].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  });
  // All locale/date formatting happens inside useMemo (render stays pure).
  const { open, recent, activeQuiet, labelOf, stateOf } = useMemo(() => {
    const fmt = (iso: string) =>
      formatClock(Date.parse(iso)) +
      " " +
      new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
    // the hub's overview clock is the reference time (fixed in tests)
    const nowMs = Date.parse(overview.data?.generatedAt ?? "");
    const hosts = overview.data?.hosts ?? [];
    const labelOf = (hostId: string | null) =>
      hostId === null ? "all hosts" : (hosts.find((h) => h.id === hostId)?.label ?? hostId);
    return {
      // quieted ones last: listed, but not counted
      open: (alerts ?? []).filter((a) => !a.resolvedAt).sort((a, b) => Number(a.suppressed ?? false) - Number(b.suppressed ?? false)).map((a) => ({ a, since: fmt(a.startedAt) })),
      recent: (alerts ?? []).filter((a) => a.resolvedAt).slice(0, 10).map((a) => ({ a, when: a.resolvedAt ? fmt(a.resolvedAt) : "" })),
      activeQuiet: (quiet.data ?? []).filter((w) => Number.isFinite(nowMs) && Date.parse(w.endsAt) > nowMs).map((w) => ({ w, until: fmt(w.endsAt) })),
      labelOf,
      stateOf: (hostId: string) => {
        const h = hosts.find((x) => x.id === hostId);
        return h ? tileState(h, overview.data?.generatedAt ?? "") : null; // loading, or a host removed since
      },
    };
  }, [alerts, overview.data, quiet.data]);
  const quieted = open.filter(({ a }) => a.suppressed).length;
  const loud = open.length - quieted;
  return (
    <section aria-labelledby="alerts-title" className="space-y-5" data-testid="alerts-page">
      <div className="flex flex-wrap items-center gap-3">
        <h1 id="alerts-title" className="text-lg font-semibold text-pi-text">Alerts</h1>
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", loud ? "bg-pi-error-soft text-pi-error" : "bg-pi-success-soft text-pi-success")} data-testid="alerts-open-count">
          {loud} open
        </span>
        {quieted > 0 && (
          <span className="rounded-full bg-pi-card-hover px-2.5 py-0.5 text-xs font-medium text-pi-text" data-testid="alerts-quieted-count">{quieted} quieted</span>
        )}
        <nav aria-label="Alerts" className="ml-auto flex gap-1 rounded-lg border border-pi-border bg-pi-card p-1">
          {TABS.map(([id, label]) => (
            <Link key={id} href={id ? `/alerts?tab=${id}` : "/alerts"} aria-current={tab === id ? "page" : undefined}
              className={cn("rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent", tab === id ? "bg-pi-accent text-pi-on-accent" : "text-pi-text-muted hover:text-pi-text")}>
              {label}
            </Link>
          ))}
        </nav>
      </div>

      {tab === "history" ? (
        <Suspense fallback={<p className="text-sm text-pi-text-muted">Loading…</p>}>
          <AlertHistory />
        </Suspense>
      ) : (
      <>
      <div className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-4 pi-elevated">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-pi-text"><Bell className="h-4 w-4" aria-hidden /> Open</h2>
        {open.length === 0 ? (
          <p className="text-sm text-pi-text-muted" data-testid="alerts-none">No open alerts. Everything is quiet.</p>
        ) : (
          <ul className="divide-y divide-pi-border" data-testid="alerts-open">
            {open.map(({ a, since }) => {
              const state = stateOf(a.hostId);
              return (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                {state && <StateBadge state={state} />}
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", a.severity === "critical" ? "bg-pi-error-soft text-pi-error" : "bg-pi-warning-soft text-pi-warning")}>{a.severity}</span>
                <span className="text-pi-text">{alertText(a)}</span>
                {a.suppressed && <span className="rounded-full border border-pi-border px-2 py-0.5 text-xs text-pi-text-muted">Quieted</span>}
                <span className="ml-auto text-xs text-pi-text-muted">since {since}</span>
              </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-4 pi-elevated">
        <h2 className="mb-2 text-sm font-semibold text-pi-text">Quiet windows</h2>
        {activeQuiet.length === 0 ? (
          <p className="text-sm text-pi-text-muted">No active quiet windows. “Quiet alerts for 1 hour” in the menu of a host in Fleet starts one.</p>
        ) : (
          <ul className="divide-y divide-pi-border" data-testid="quiet-windows">
            {activeQuiet.map(({ w, until }) => (
              <li key={w.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-medium text-pi-text">{labelOf(w.hostId)}</span>
                <span className="text-pi-text-muted">until {until}</span>
                <button
                  type="button"
                  className="ml-auto rounded-md border border-pi-border px-3 py-1.5 text-xs font-medium text-pi-text hover:bg-pi-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent disabled:opacity-60"
                  aria-label={`End the quiet window for ${labelOf(w.hostId)} now`}
                  disabled={endQuiet.isPending}
                  onClick={() => endQuiet.mutate(w.id)}
                >
                  End now
                </button>
              </li>
            ))}
          </ul>
        )}
        {endQuiet.isError && <p role="alert" className="mt-2 text-sm text-pi-error">Could not end the quiet window.</p>}
      </div>

      <div className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-4 pi-elevated">
        <h2 className="mb-2 text-sm font-semibold text-pi-text">Recent</h2>
        {recent.length === 0 && <p className="text-sm text-pi-text-muted">Nothing resolved in the last hour.</p>}
        <ul className="divide-y divide-pi-border">
          {recent.map(({ a, when }) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 py-2 text-sm text-pi-text-muted">
              <CheckCircle2 className="h-4 w-4 text-pi-success" aria-hidden />
              <span>{alertText(a)}</span>
              <span className="ml-auto text-xs">resolved {when}</span>
            </li>
          ))}
        </ul>
      </div>

      <AlertPolicyEditor />
      </>
      )}
    </section>
  );
}
