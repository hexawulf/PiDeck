// 4.0 on-demand 24 h CPU heatmap for one host on the fleet page. The
// /api/history request fires ONLY after the user opens it (enabled: open);
// there is no per-host polling: one fetch per open, revalidated at most every 5 min.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { getQueryFn } from "@/lib/queryClient";
import { historySchema } from "@/widgets/schemas";
import { formatClock, parseDbTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const fetchJson = getQueryFn<unknown>({ on401: "throw" });

const HOUR_MS = 3_600_000;

/**
 * 24 one-hour cells (avg cpu) ending at `nowMs`, oldest → newest. An hour without
 * samples stays in place as "no data", so an outage is visible. Labels are local time.
 */
export function heatmapCells(rows: { timestamp: string; cpuUsage: number | null }[], nowMs: number): { label: string; value: number | null }[] {
  const start = nowMs - 24 * HOUR_MS;
  const buckets = Array.from({ length: 24 }, () => ({ sum: 0, n: 0 }));
  for (const r of rows) {
    const t = parseDbTimestamp(r.timestamp);
    if (r.cpuUsage === null || !(t >= start && t <= nowMs)) continue;
    const b = buckets[Math.min(23, Math.floor((t - start) / HOUR_MS))];
    b.sum += r.cpuUsage;
    b.n += 1;
  }
  return buckets.map((b, i) => ({
    label: `${formatClock(start + i * HOUR_MS)}–${formatClock(start + (i + 1) * HOUR_MS)}`,
    value: b.n ? Math.round(b.sum / b.n) : null,
  }));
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
  const cells = useMemo(() => heatmapCells(q.data ?? [], q.dataUpdatedAt), [q.data, q.dataUpdatedAt]);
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
