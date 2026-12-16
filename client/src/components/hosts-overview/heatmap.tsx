// 4.0 on-demand 24 h CPU heatmap for one host on the fleet page. The
// /api/history request fires ONLY after the user opens it (enabled: open);
// there is no per-host polling: one fetch per open, revalidated at most every 5 min.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { getQueryFn } from "@/lib/queryClient";
import { historySchema } from "@/widgets/schemas";
import { cn } from "@/lib/utils";

const fetchJson = getQueryFn<unknown>({ on401: "throw" });

/** Bucket the history rows into 24 one-hour cells (avg cpu), oldest → newest. */
export function heatmapCells(rows: { timestamp: string; cpuUsage: number | null }[]): { label: string; value: number | null }[] {
  const buckets = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    const hour = r.timestamp.slice(0, 13); // "YYYY-MM-DD HH"
    const b = buckets.get(hour) ?? { sum: 0, n: 0 };
    if (r.cpuUsage !== null) { b.sum += r.cpuUsage; b.n += 1; }
    buckets.set(hour, b);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(-24)
    .map(([hour, b]) => ({ label: `${hour.slice(11)}:00`, value: b.n ? Math.round(b.sum / b.n) : null }));
}

const cellTone = (v: number | null) =>
  v === null ? "bg-pi-card-hover" : v >= 90 ? "bg-pi-error" : v >= 70 ? "bg-pi-error-soft" : v >= 50 ? "bg-pi-warning-soft" : "bg-pi-success-soft";

export function HostHeatmap({ hostId, label }: { hostId: string; label: string }) {
  const [open, setOpen] = useState(false);
  // getQueryFn fetches queryKey[0], so the key carries the full URL.
  const url = `/api/history?host=${encodeURIComponent(hostId)}&range=24h`;
  const q = useQuery({
    queryKey: [url],
    queryFn: async (ctx) => historySchema.parse(await fetchJson(ctx)) as z.infer<typeof historySchema>,
    enabled: open, // the ONLY trigger: no polling, no request until the user opens it
    staleTime: 300_000,
    refetchInterval: false,
  });
  const cells = useMemo(() => heatmapCells(q.data ?? []), [q.data]);
  return (
    <div className="pt-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="rounded-md border border-pi-border bg-pi-card px-2 py-1 text-xs text-pi-text hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
        data-testid={`heatmap-toggle-${hostId}`}
      >
        {open ? "Hide 24 h heatmap" : "Show 24 h heatmap"}
      </button>
      {open && (
        <div className="mt-2" data-testid={`heatmap-${hostId}`}>
          {q.isPending ? (
            <p className="text-xs text-pi-text-muted">Loading 24 h history…</p>
          ) : q.isError ? (
            <p role="alert" className="text-xs text-pi-error">Couldn't load history: {q.error.message}</p>
          ) : (
            <>
              <div className="grid grid-cols-12 gap-0.5" role="img" aria-label={`CPU heatmap for the last 24 hours of ${label}`}>
                {cells.map((c, i) => (
                  <span
                    key={i}
                    title={`${c.label} — ${c.value === null ? "no data" : `${c.value}% CPU`}`}
                    data-testid={`heatmap-cell-${hostId}-${i}`}
                    className={cn("h-4 rounded-[2px]", cellTone(c.value))}
                  />
                ))}
              </div>
              <p className="mt-1 text-[10px] text-pi-text-muted">CPU per hour, last 24 h — one request when opened</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
