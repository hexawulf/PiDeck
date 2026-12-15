// Pure helpers for the uPlot time-series chart (S2): points → uPlot aligned
// data (x in UNIX seconds, nulls preserved so gaps stay gaps), the y-range, and
// the aria summary text. No DOM, no uPlot import at runtime — unit-testable.
import type { Point } from "@/lib/downsample";
import { formatNumber } from "@/lib/format";
import type { Series } from "./HistoryChart";
import type uPlot from "uplot";

/** points (t in ms) → uPlot AlignedData: [xs in seconds, ...one array per series]. Nulls stay null so gaps break the line. */
export function toAlignedData(points: Point[], series: Series[]): uPlot.AlignedData {
  const xs: number[] = new Array(points.length);
  const cols: (number | null)[][] = series.map(() => new Array(points.length));
  for (let i = 0; i < points.length; i++) {
    xs[i] = points[i].t / 1000;
    for (let s = 0; s < series.length; s++) {
      const v = points[i][series[s].key];
      cols[s][i] = typeof v === "number" && Number.isFinite(v) ? v : null;
    }
  }
  return [xs, ...cols] as uPlot.AlignedData;
}

/**
 * The y axis starts at zero: these are filled rate charts, and a cut-off axis
 * turns a small dip into an apparent collapse. 5% headroom on top.
 */
export function yRange(min: number, max: number): [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (lo === hi) return [0, 1];
  const pad = (hi - lo) * 0.05;
  return [lo < 0 ? lo - pad : 0, hi > 0 ? hi + pad : 0];
}

export type SeriesStats = { min: number; max: number; last: number | null; nulls: number };

export function seriesStats(points: Point[], key: string): SeriesStats {
  let min = Infinity;
  let max = -Infinity;
  let last: number | null = null;
  let nulls = 0;
  for (const p of points) {
    const v = p[key];
    if (typeof v === "number" && Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
      last = v;
    } else nulls++;
  }
  if (min === Infinity) { min = 0; max = 0; }
  return { min, max, last, nulls };
}

/** The aria summary: same numbers the canvas and the table show. */
export function summarizeChart(label: string, points: Point[], series: Series[], domain: [number, number], unit: string, tick: (t: number) => string): string {
  const parts = series.map((s) => {
    const st = seriesStats(points, s.key);
    return `${s.name} min ${formatNumber(st.min)} ${unit}, max ${formatNumber(st.max)} ${unit}, last ${st.last === null ? "none" : `${formatNumber(st.last)} ${unit}`}`;
  });
  const gaps = series.reduce((n, s) => n + seriesStats(points, s.key).nulls, 0);
  return `${label}: ${points.length} samples from ${tick(domain[0])} to ${tick(domain[1])}. ${parts.join(". ")}.${gaps > 0 ? ` ${gaps} missing values shown as gaps.` : ""}`;
}
