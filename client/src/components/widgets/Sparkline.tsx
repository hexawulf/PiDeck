import { cn } from "@/lib/utils";

/** Lightweight pure-SVG inline sparkline (no Recharts dependency). */
export function Sparkline({
  values,
  className,
  label,
  min,
  max,
}: {
  values: Array<number | null | undefined>;
  className?: string | undefined;
  label?: string | undefined;
  min?: number | undefined;
  max?: number | undefined;
}) {
  const clean = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (clean.length < 2) return null;

  const w = 120;
  const h = 24;
  const padY = 2;
  const lo = min ?? Math.min(...clean);
  const hi = max ?? Math.max(...clean);
  const span = hi - lo || 1;

  const pts = clean.map((v, i) => {
    const x = (i / (clean.length - 1)) * w;
    const y = h - padY - ((v - lo) / span) * (h - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const polyline = pts.join(" ");
  const area = `0,${h} ${polyline} ${w},${h}`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      role={label ? "img" : "presentation"}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-testid="sparkline"
      className={cn("h-6 w-full text-pi-accent-text", className)}
    >
      <polygon points={area} fill="currentColor" fillOpacity="0.12" />
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        points={polyline}
      />
    </svg>
  );
}
