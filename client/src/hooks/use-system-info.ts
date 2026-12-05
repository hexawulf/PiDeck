import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useWidgetQuery } from "@/widgets/useWidgetQuery";
import { historySchema, systemInfoSchema } from "@/widgets/schemas";
import { useHost } from "@/hosts/HostProvider";

// /api/system/info is read-only: history rows and alerts come from the
// server's 60s sampler (server/services/sampler.ts), not from these polls.
export function useSystemInfo() {
  return useWidgetQuery("/api/system/info", 5000, systemInfoSchema);
}

/**
 * The hub records every host's history (docs/plans/multi-host-h2.md), so this
 * always asks the hub: /api/system/history for itself (the 2.4 path), else
 * /api/history?host=<id>. The host id is in the path, so caches never mix.
 */
export function useHistory(long?: "3d" | "7d" | "30d" | "90d") {
  const host = useHost();
  // Long ranges come bucket-averaged or hourly-rolled-up from the hub and change slowly: poll every 5 min.
  const url = long
    ? `/api/history?host=${encodeURIComponent(host.id)}&range=${long}`
    : host.isLocal
      ? "/api/system/history"
      : `/api/history?host=${encodeURIComponent(host.id)}&range=24h`;
  return useWidgetQuery(url, long ? 300_000 : 60_000, historySchema, { scope: "hub" });
}

/** Last ~1h slice of the shared history cache for inline KPI sparklines (zero extra requests). */
export function useSparklineSeries(pick: (row: {
  cpuUsage: number | null;
  memoryUsage: number | null;
  temperature: number | null;
  networkRx: number | null;
  networkTx: number | null;
}) => number | null): number[] {
  const { data } = useHistory();
  if (!data || data.length < 2) return [];
  const slice = data.slice(-60);
  const step = Math.max(1, Math.floor(slice.length / 20));
  const pts: number[] = [];
  for (let i = 0; i < slice.length; i += step) {
    const v = pick(slice[i]);
    if (typeof v === "number" && Number.isFinite(v)) pts.push(v);
  }
  const last = pick(slice[slice.length - 1]);
  if (typeof last === "number" && Number.isFinite(last) && pts[pts.length - 1] !== last) pts.push(last);
  return pts;
}

export function useUpdateSystem() {
  return useMutation({
    mutationFn: () => apiRequest("POST", "/api/system/update"),
  });
}
