import { cn } from "@/lib/utils";
import { Sparkline } from "./Sparkline";

/** Big number + optional bar + optional 1h SVG sparkline + caption, shared by the stat widgets. */
export function Meter({
  value,
  valueClassName,
  percent,
  barClassName = "bg-pi-accent",
  label,
  caption,
  sparkline,
  sparklineClassName,
  sparklineMin,
  sparklineMax,
}: {
  value: string;
  valueClassName?: string;
  percent?: number;
  barClassName?: string;
  label: string;
  caption?: React.ReactNode;
  sparkline?: Array<number | null | undefined>;
  sparklineClassName?: string;
  sparklineMin?: number;
  sparklineMax?: number;
}) {
  const pct = percent === undefined ? undefined : Math.max(0, Math.min(100, percent));
  return (
    <div className="flex h-full flex-col justify-between gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className={cn("shrink-0 text-2xl font-bold tabular-nums", valueClassName)}>{value}</p>
        {sparkline && sparkline.length >= 2 && (
          <div className="w-20 min-w-0">
            <Sparkline
              values={sparkline}
              className={sparklineClassName}
              min={sparklineMin}
              max={sparklineMax}
            />
          </div>
        )}
      </div>
      {pct !== undefined && (
        <div
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          className="h-2 w-full rounded-full bg-pi-darker"
        >
          <div className={cn("h-2 rounded-full transition-all duration-500", barClassName)} style={{ width: `${pct}%` }} />
        </div>
      )}
      {caption && <div className="text-xs text-pi-text-muted">{caption}</div>}
    </div>
  );
}
