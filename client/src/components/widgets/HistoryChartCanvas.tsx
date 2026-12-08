import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Point } from "@/lib/downsample";
import { formatNumber } from "@/lib/format";
import type { Series } from "./HistoryChart";

export default function HistoryChartCanvas({
  id,
  points,
  series,
  domain,
  unit,
  tick,
}: {
  id: string;
  points: Point[];
  series: Series[];
  domain: [number, number];
  unit: string;
  tick: (t: number) => string;
}) {
  return (
    <div className="h-[var(--pi-chart-h)] min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={s.color} stopOpacity={0.6} />
                <stop offset="95%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--pi-border)" strokeOpacity={0.6} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={domain}
            tickFormatter={tick}
            stroke="var(--pi-text-muted)"
            fontSize={11}
            minTickGap={24}
          />
          <YAxis
            stroke="var(--pi-text-muted)"
            fontSize={11}
            width={52}
            tickFormatter={(v: number) => formatNumber(v)}
            label={{ value: unit, angle: -90, position: "insideLeft", fill: "var(--pi-text-muted)", fontSize: 11, dy: 16 }}
          />
          <Tooltip
            labelFormatter={(t) => tick(Number(t))}
            formatter={(v) => (typeof v === "number" ? `${formatNumber(v)} ${unit}` : "—")}
            contentStyle={{ background: "var(--pi-card)", border: "1px solid var(--pi-border)", borderRadius: 6, fontSize: 12 }}
            labelStyle={{ color: "var(--pi-text-muted)" }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.color}
              fill={`url(#${id}-${s.key})`}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
