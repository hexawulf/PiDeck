// TimeSeriesChart (S2): one uPlot canvas behind the history widgets, replacing
// recharts. Same data (points from downsample), ranges, gaps (nulls break the
// line), units, colours (--pi-chart-* tokens, re-resolved on every draw so a
// theme switch repaints) and legend. New: crosshair synced across the charts
// of one host (cursor.sync), drag-to-zoom with a reset button, a data-table
// view and an aria summary — all fed from the same `points` array that is
// plotted, so table, summary and canvas cannot disagree.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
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

/**
 * Any CSS colour (hsl()/rgb()/hex, comma or space syntax, as getComputedStyle
 * returns them) → translucent version in the comma `rgba(r, g, b, a)` form that
 * CanvasGradient.addColorStop always accepts (space-separated hsl() is rejected
 * by the canvas parser).
 */
export function withAlpha(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const hsl = /^hsla?\(([^)]*)\)$/i.exec(color.trim());
  if (hsl) {
    const parts = hsl[1].split(/[\s,/]+/).filter(Boolean);
    const h = parts[0], sat = parts[1], lig = parts[2];
    const hue = Number.parseFloat(h);
    const s = Number.parseFloat(sat) / (sat.endsWith("%") ? 100 : 1);
    const l = Number.parseFloat(lig) / (lig.endsWith("%") ? 100 : 1);
    if ([hue, s, l].every(Number.isFinite)) {
      const c = (1 - Math.abs(2 * l - 1)) * s;
      const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
      const m = l - c / 2;
      const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
      return `rgba(${Math.round((r + m) * 255)}, ${Math.round((g + m) * 255)}, ${Math.round((b + m) * 255)}, ${a})`;
    }
  }
  const rgb = /^rgba?\(([^)]*)\)$/i.exec(color.trim());
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    const [r, g, b] = parts.slice(0, 3).map((v) => Math.round(Number.parseFloat(v) * (v.endsWith("%") ? 2.55 : 1)));
    if ([r, g, b].every(Number.isFinite)) return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((ch) => ch + ch).join("");
    const n = parseInt(h.slice(0, 6), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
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

const toolButton =
  "min-h-6 shrink-0 rounded border border-pi-border px-1.5 py-0.5 text-xs text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text";

const FONT = "11px system-ui, sans-serif";

type ChartHost = HTMLDivElement & { __uplot?: uPlot | null };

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
  const hostRef = useRef<ChartHost>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const uRef = useRef<uPlot | null>(null);
  /** Read by the instance's hooks, which outlive a domain. */
  const latest = useRef<{ domainSec: [number, number] } | null>(null);
  /** The zoomed x range in seconds (null = full) and the length of the range it was made in. */
  const zoomRef = useRef<{ span: number; min: number; max: number } | null>(null);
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
        x: { time: true, auto: false },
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
        { label: "Time", value: (_self: uPlot, v: number | null) => (v == null ? "—" : tick(v * 1000)) },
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
      // Mounted in the footer: uPlot's height excludes the legend, so a legend inside
      // the measured box would make the box, and then the canvas, grow without end.
      legend: { show: true, mount: (_self, el) => legendRef.current?.appendChild(el) },
      hooks: {
        setScale: [
          (u, key) => {
            if (key !== "x" || !latest.current) return;
            const [from, to] = latest.current.domainSec;
            const min = u.scales.x.min ?? from;
            const max = u.scales.x.max ?? to;
            const full = Math.abs(min - from) < 1 && Math.abs(max - to) < 1;
            zoomRef.current = full ? null : { span: to - from, min, max };
            setZoomed(!full);
          },
        ],
      },
    };
  }, [series, unit, tick, syncKey]);

  // Create once per set of options (a poll moves `domain` every minute and must not
  // recreate the chart); cleanup leaves no instance, observer or legend behind.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const u = new uPlot(opts, undefined, host);
    uRef.current = u;
    host.__uplot = u;
    const fit = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width > 0 && height > 0 && (u.width !== width || u.height !== height)) u.setSize({ width, height });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    // Theme switch: repaint so the token-resolving stroke fns re-read the tokens.
    const mo = new MutationObserver(() => u.redraw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-density", "style"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
      u.destroy();
      uRef.current = null;
      host.__uplot = null;
    };
  }, [opts]);

  // New data, domain or instance: keep the zoom unless another range was picked.
  useLayoutEffect(() => {
    latest.current = { domainSec };
    const u = uRef.current;
    if (!u) return;
    const [from, to] = domainSec;
    const zoom = zoomRef.current;
    const keep = zoom !== null && Math.abs(zoom.span - (to - from)) < 1 && zoom.max > from;
    u.batch(() => {
      u.setData(data, false);
      // An explicit x scale also rescales y and redraws.
      u.setScale("x", keep ? { min: zoom.min, max: zoom.max } : { min: from, max: to });
    });
  }, [opts, data, domainSec]);

  const resetZoom = () => uRef.current?.setScale("x", { min: domainSec[0], max: domainSec[1] });

  // The box has a definite height and its parts share it: the canvas follows the
  // box, never the other way round.
  return (
    <div className="flex h-[var(--pi-chart-h)] min-w-0 flex-col" data-chart-box>
      <p className="sr-only" data-testid={`chart-summary-${id}`}>{summary}</p>
      {showTable && (
        <div className="min-h-0 flex-1 overflow-auto" role="region" tabIndex={0} aria-label={`${label} data table`} data-testid={`chart-table-${id}`}>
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
      <div
        ref={hostRef}
        className={cn("min-h-0 min-w-0 flex-1 overflow-hidden", showTable && "hidden")}
        data-chart-root
        data-chart-id={id}
        role="img"
        aria-label={summary}
        aria-hidden={showTable}
      />
      {/* Fixed height: hovering changes the legend text, which must not resize the canvas. */}
      <div className="flex h-9 shrink-0 items-center gap-1">
        <div ref={legendRef} className={cn("pi-chart-legend min-w-0 flex-1", showTable && "invisible")} />
        {zoomed && !showTable && (
          <button type="button" onClick={resetZoom} className={toolButton} title="Reset zoom" aria-label="Reset zoom" data-testid={`chart-reset-${id}`}>
            Reset
          </button>
        )}
        <button type="button" aria-pressed={showTable} onClick={() => setShowTable((v) => !v)} className={toolButton} data-testid={`chart-table-toggle-${id}`}>
          Table
        </button>
      </div>
    </div>
  );
}
