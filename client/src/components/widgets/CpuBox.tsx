import { useSparklineSeries, useSystemInfo } from "@/hooks/use-system-info";
import { QueryState } from "@/widgets/WidgetFrame";
import { Meter } from "./Meter";

export function CpuBox() {
  const query = useSystemInfo();
  const spark = useSparklineSeries((r) => r.cpuUsage);
  const avg = spark.length >= 2 ? Math.round(spark.reduce((a, b) => a + b, 0) / spark.length) : null;
  return (
    <QueryState query={query}>
      {(d) => (
        <Meter
          label="CPU usage"
          value={`${d.cpu.toFixed(1)}%`}
          percent={d.cpu}
          barClassName="bg-pi-accent"
          sparkline={spark}
          sparklineMin={0}
          sparklineMax={100}
          caption={avg !== null ? `1h avg ${avg}%` : "Live utilization"}
        />
      )}
    </QueryState>
  );
}
