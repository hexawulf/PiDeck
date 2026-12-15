// TimeSeriesChart (S2): one uPlot canvas behind the history widgets, replacing
// recharts. Same data (points from downsample), ranges, gaps (nulls break the
// line), units, colours (--pi-chart-* tokens, re-resolved on every draw so a
// theme switch repaints) and legend. New: crosshair synced across the charts
// of one host (cursor.sync), drag-to-zoom with a reset button, a data-table
// view and an aria summary — all fed from the same `points` array that is
// plotted, so table, summary and canvas cannot disagree.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { Point } from "@/lib/downsample";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Series } from "./HistoryChart";
import { summarizeChart, toAlignedData, yRange } from "./chart-data";

/** Read a --pi-* token's computed value ("var(--pi-chart-1)" → "hsl(...)"). */
function token(name: string): string {
  const inner = name.replace(/^var\(/, "").replace(/\)$/, "").trim();
  return getComputedStyle(document.documentElement).getPropertyValue(inner).trim();
}

/** Any CSS colour (hsl()/rgb()/hex, as getComputedStyle returns them) → translucent version. */
function withAlpha(color: string, alpha: number): string {
  const hsl = /^hsl\((.*)\)$/.exec(color);
  if (hsl) return `hsl(${hsl[1]} / ${alpha})`;
  const rgb = /^rgba?\(([^)]*)\)$/.exec(color);
  if (rgb) return `rgba(${rgb[1].split(",").map((s) => s.trim()).join(",")}, ${alpha})`;
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  return color;
}

/** Vertical area fill like the old gradient: 0.6 alpha at the line → 0 at the axis. */
function areaFill(self: uPlot, color: string) {
  const c = token(color);
  const top = self.bbox?.top ?? 0;
  const height = self.bbox?.height ?? 0;
  if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) return withAlpha(c, 0.25);
  const g = self.ctx.createLinearGradient(0, top, 0, top + height);
  g.addColorStop(0, withAlpha(c, 0.6));
  g.addColorStop(1, withAlpha(c, 0));
  return g;
}

const FONT = "11px system-ui, sans-serif";

type Extras = { __ro?: ResizeObserver | undefined; __mo?: MutationObserver | undefined; __uplot?: uPlot | null };

function detachExtras(host: HTMLElement) {
  const e = host as unknown as Extras;
  e.__ro?.disconnect();
  e.__mo?.disconnect();
  e.__ro = undefined;
  e.__mo = undefined;
  e.__uplot = null;
}

export default function TimeSeriesChart({
  id,
  label,
  points,
  series,
  domain,
  unit,
  tick,
  syncKey,
}: {
  id: string;
  label: string;
  points: Point[];
  series: Series[];
  domain: [number, number];
  unit: string;
  tick: (t: number) => string;
  syncKey: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const uRef = useRef<uPlot | null>(null);
  const optsRef = useRef<uPlot.Options | null>(null);
  const zoomedRef = useRef(false);
  const [zoomed, setZoomed] = useState(false);
  const [showTable, setShowTable] = useState(false);

  const domainSec: [number, number] = useMemo(() => [domain[0] / 1000, domain[1] / 1000], [domain]);
  const data = useMemo(() => toAlignedData(points, series), [points, series]);
  const summary = useMemo(
    () => summarizeChart(label, points, series, domain, unit, tick),
    [label, points, series, domain, unit, tick],
  );

  const opts = useMemo<uPlot.Options>(() => {
    const muted = () => token("var(--pi-text-muted)");
    const border = () => token("var(--pi-border)");
    return {
      width: 320,
      height: 200,
      padding: [8, 8, 0, 0],
      scales: {
        x: { time: true, min: domainSec[0], max: domainSec[1] },
        y: { auto: true, range: (_u, min, max) => yRange(min ?? 0, max ?? 1) },
      },
      axes: [
        {
          side: 2,
          scale: "x",
          size: 26,
          gap: 4,
          font: FONT,
          stroke: muted,
          space: 64,
          values: (_self, splits) => splits.map((v) => (v == null ? "" : tick(v * 1000))),
          grid: { show: true, stroke: border, width: 1, dash: [3, 3] },
          ticks: { show: true, stroke: border, width: 1, size: 4 },
        },
        {
          side: 3,
          scale: "y",
          size: 52,
          gap: 4,
          font: FONT,
          stroke: muted,
          label: unit,
          labelSize: 16,
          labelFont: FONT,
          space: 44,
          values: (_self, splits) => splits.map((v) => (v == null ? "" : formatNumber(v))),
          grid: { show: true, stroke: border, width: 1, dash: [3, 3] },
          ticks: { show: true, stroke: border, width: 1, size: 4 },
        },
      ],
      series: [
        { label: "Time" },
        ...series.map((s, i) => ({
          label: s.name,
          scale: "y",
          // Resolved at draw time: a theme switch only needs u.redraw().
          stroke: () => token(s.color),
          fill: (self: uPlot) => areaFill(self, s.color),
          width: 1.5,
          value: (_self: uPlot, raw: number, idx: number | null) => (idx == null || raw == null ? "—" : `${formatNumber(raw)} ${unit}`),
          // keep the old key so nothing external changes
          class: `pi-chart-series-${i + 1}`,
        })),
      ],
      cursor: {
        show: true,
        x: true,
        y: false,
        drag: { x: true, y: false, setScale: true, dist: 4 },
        sync: { key: syncKey, scales: ["x", null] },
        points: { show: true, size: 5 },
      },
      select: { show: true, over: true, left: 0, top: 0, width: 0, height: 0 },
      legend: { show: true },
      hooks: {
        setScale: [
          (u, key) => {
            if (key !== "x" || !uRef.current) return;
            const min = u.scales.x.min ?? domainSec[0];
            const max = u.scales.x.max ?? domainSec[1];
            const full = Math.abs(min - domainSec[0]) < 1 && Math.abs(max - domainSec[1]) < 1;
            zoomedRef.current = !full;
            setZoomed(!full);
          },
        ],
      },
    };
  }, [series, unit, tick, domainSec, syncKey]);

  // Create / update / recreate the chart. One effect owns the instance.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || points.length === 0) return;
    const prevOpts = optsRef.current;
    let u = uRef.current;
    if (!u || prevOpts !== opts) {
      if (u) {
        u.destroy();
        detachExtras(host);
      }
      u = new uPlot(opts, data, host);
      uRef.current = u;
      optsRef.current = opts;
      (host as unknown as { __uplot: uPlot | null }).__uplot = u;
      const ro = new ResizeObserver(() => {
        const w = host.clientWidth;
        const h = host.clientHeight;
        if (w > 0 && h > 0 && (u!.width !== w || u!.height !== h)) u!.setSize({ width: w, height: h });
      });
      ro.observe(host);
      // Theme switch: repaint so the token-resolving stroke fns re-read the tokens.
      const mo = new MutationObserver(() => u!.redraw());
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-density", "style"] });
      (host as unknown as { __ro?: ResizeObserver; __mo?: MutationObserver }).__ro = ro;
      (host as unknown as { __mo?: MutationObserver }).__mo = mo;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w > 0 && h > 0) u.setSize({ width: w, height: h });
      zoomedRef.current = false;
      setZoomed(false);
    } else {
      u.setData(data, false);
      if (!zoomedRef.current) u.setScale("x", { min: domainSec[0], max: domainSec[1] });
    }
  }, [opts, data, domainSec, points.length]);

  // Cleanup on unmount: no leaked instance, ResizeObserver or MutationObserver.
  useEffect(() => {
    const host = hostRef.current;
    return () => {
      if (uRef.current) {
        uRef.current.destroy();
        uRef.current = null;
      }
      if (host) detachExtras(host);
    };
  }, []);

  if (points.length === 0) return null;

  const resetZoom = () => {
    zoomedRef.current = false;
    setZoomed(false);
    uRef.current?.setScale("x", { min: domainSec[0], max: domainSec[1] });
  };

  return (
    <div className="flex h-full min-w-0 flex-col gap-1">
      <div className="flex items-center justify-end gap-1">
        {zoomed && (
          <button
            type="button"
            onClick={resetZoom}
            className="rounded border border-pi-border px-1.5 py-0.5 text-xs text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text"
            data-testid={`chart-reset-${id}`}
          >
            Reset zoom
          </button>
        )}
        <button
          type="button"
          aria-pressed={showTable}
          onClick={() => setShowTable((v) => !v)}
          className="rounded border border-pi-border px-1.5 py-0.5 text-xs text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text"
          data-testid={`chart-table-toggle-${id}`}
        >
          {showTable ? "Chart" : "Table"}
        </button>
      </div>
      {showTable && (
        <div className="min-h-0 flex-1 overflow-auto" role="region" aria-label={`${label} data table`} data-testid={`chart-table-${id}`}>
          <table className="w-full table-fixed text-left text-xs tabular-nums">
            <caption className="sr-only">{summary}</caption>
            <thead>
              <tr className="text-pi-text-muted">
                <th className="w-24 px-1 py-0.5 font-medium">Time</th>
                {series.map((s) => (
                  <th key={s.key} className="px-1 py-0.5 font-medium">{s.name} ({unit})</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((p, i) => (
                <tr key={p.t} className={cn(i % 2 && "bg-pi-card-hover/40")}>
                  <td className="truncate px-1 py-0.5 text-pi-text-muted">{tick(p.t)}</td>
                  {series.map((s) => {
                    const v = p[s.key];
                    return (
                      <td key={s.key} className="truncate px-1 py-0.5">
                        {typeof v === "number" ? `${formatNumber(v)} ${unit}` : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <>
        <p className="sr-only" data-testid={`chart-summary-${id}`}>{summary}</p>
        <div
          ref={hostRef}
          className={cn("h-[var(--pi-chart-h)] min-w-0 flex-1", showTable && "hidden")}
          data-chart-root
          data-chart-id={id}
          role="img"
          aria-label={summary}
          aria-hidden={showTable}
        />
      </>
    </div>
  );
}
