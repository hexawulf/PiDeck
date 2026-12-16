import { lazy, Suspense, useMemo, useState } from "react";
import { useHistory } from "@/hooks/use-system-info";
import { downsample, type Point } from "@/lib/downsample";
import { formatClock, formatDayClock, parseDbTimestamp, rateScale } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { QueryState } from "@/widgets/WidgetFrame";
import { useHost, useHostSummary } from "@/hosts/HostProvider";
import type { z } from "zod";
import type { historySchema } from "@/widgets/schemas";

// uPlot loads only when a chart widget actually renders data.
const TimeSeriesChart = lazy(() => import("./TimeSeriesChart"));

type HistoryRow = z.infer<typeof historySchema>[number];

export const RANGES = [
  { id: "15m", label: "15m", ms: 15 * 60_000 },
  { id: "1h", label: "1h", ms: 60 * 60_000 },
  { id: "6h", label: "6h", ms: 6 * 60 * 60_000 },
  { id: "24h", label: "24h", ms: 24 * 60 * 60_000 },
  { id: "3d", label: "3d", ms: 3 * 24 * 60 * 60_000 },
  { id: "7d", label: "7d", ms: 7 * 24 * 60 * 60_000 },
  { id: "30d", label: "30d", ms: 30 * 24 * 60 * 60_000 },
  { id: "90d", label: "90d", ms: 90 * 24 * 60 * 60_000 },
] as const;
export type RangeId = (typeof RANGES)[number]["id"];

/** Ranges the hub keeps enough raw history (PIDECK_HISTORY_HOURS) or hourly rollups (PIDECK_ROLLUP_DAYS) for. */
export function rangesFor(historyHours: number | undefined, rollupDays?: number): (typeof RANGES)[number][] {
  const keptMs = (historyHours ?? 24) * 3_600_000;
  const rollupMs = typeof rollupDays === "number" ? rollupDays * 86_400_000 : 0;
  return RANGES.filter((r) => {
    if (r.ms <= 24 * 3_600_000) return true;
    if (r.id === "3d") return r.ms <= keptMs;
    return r.ms <= keptMs || r.ms <= rollupMs;
  });
}

export type Series = {
  key: string;
  name: string;
  field: keyof Omit<HistoryRow, "timestamp">;
  color: string; // CSS var, e.g. "var(--pi-chart-1)"
};

/** History rows → points within [now - rangeMs, now], downsampled to ≤300. */
export function toChartPoints(rows: HistoryRow[], series: Series[], rangeMs: number, now: number): Point[] {
  const from = now - rangeMs;
  const pts: Point[] = [];
  for (const row of rows) {
    const t = parseDbTimestamp(row.timestamp);
    if (!Number.isFinite(t) || t < from || t > now) continue;
    const p = { t } as Point;
    for (const s of series) (p as Record<string, number | null>)[s.key] = row[s.field];
    pts.push(p);
  }
  return downsample(pts, 300);
}

function RangePicker({ value, onChange, label, ranges }: { value: RangeId; onChange: (r: RangeId) => void; label: string; ranges: (typeof RANGES)[number][] }) {
  return (
    <div role="group" aria-label={`${label} time range`} className="flex rounded-md border border-pi-border p-0.5">
      {ranges.map((r) => (
        <button
          key={r.id}
          type="button"
          aria-pressed={value === r.id}
          onClick={() => onChange(r.id)}
          className={cn(
            "min-h-6 rounded px-1.5 py-0.5 text-xs",
            value === r.id ? "bg-pi-accent text-pi-on-accent" : "text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text",
          )}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

export function HistoryChart({ id, label, series, current }: { id: string; label: string; series: Series[]; current?: React.ReactNode }) {
  const auth = useAuth();
  const ranges = rangesFor(auth.user?.historyHours, auth.user?.rollupDays);
  const host = useHost();
  const oldAgent = useHostSummary(host.id)?.history === "unsupported";
  const [picked, setRange] = useState<RangeId>("1h");
  const range = ranges.some((r) => r.id === picked) ? picked : "1h";
  const rangeMs = RANGES.find((r) => r.id === range)!.ms;
  const long = range === "3d" || range === "7d" || range === "30d" || range === "90d";
  const isRollup = range === "7d" || range === "30d" || range === "90d";
  const query = useHistory(long ? range : undefined);
  const tick = long ? formatDayClock : formatClock;

  const [mountTime] = useState(() => Date.now());
  const now = query.dataUpdatedAt || mountTime;

  // Recompute only when a new history payload arrives or the range changes.
  const { points, scale, domain } = useMemo(() => {
    const points = query.data ? toChartPoints(query.data, series, rangeMs, now) : [];
    let max = 0;
    for (const p of points) for (const s of series) max = Math.max(max, p[s.key] ?? 0);
    // Scale the data (not the tick labels) so the y axis shows round ticks in the shown unit.
    const scale = rateScale(max);
    const scaled = scale.divisor === 1 ? points : points.map((p) => {
      const q = { ...p };
      for (const s of series) {
        const v = p[s.key];
        (q as Record<string, number | null>)[s.key] = v === null ? null : v / scale.divisor;
      }
      return q;
    });
    return { points: scaled, scale, domain: [now - rangeMs, now] as [number, number] };
  }, [query.data, series, rangeMs, now]);

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-pi-text-muted tabular-nums">{current}</div>
        <RangePicker value={range} onChange={setRange} label={label} ranges={ranges} />
      </div>
      <QueryState
        query={query}
        isEmpty={() => points.length === 0}
        emptyText={
          oldAgent
            ? "This agent is older than 2.5: update the agent for history."
            : `No samples in the last ${range}. The hub records one per minute while it can reach the host.`
        }
      >
        {() => (
          <Suspense fallback={<div className="h-[var(--pi-chart-h)] min-w-0" />}>
            <TimeSeriesChart
              id={id}
              label={label}
              points={points}
              series={series}
              domain={domain}
              unit={scale.unit}
              tick={tick}
              syncKey={`pideck-chart-${host.id}`}
            />
          </Suspense>
        )}
      </QueryState>
      <p className="text-xs text-pi-text-muted">
        {isRollup
          ? "Hourly rollups retained up to 90 days — gaps mean the host was unreachable."
          : "Sampled every minute by the hub — gaps mean the host was unreachable."}
      </p>
    </div>
  );
}
