import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { getQueryFn } from "@/lib/queryClient";
import { useLive } from "@/live/use-live";
import { formatClock } from "@/lib/format";

// Alerts are raised by the hub's 60s sampler for every host
// (server/services/sampler.ts). This poll only picks them up for the toast,
// or the live channel delivers them at the same pace (S3). Either way it keeps a fixed 7s and deliberately ignores the refresh speed and
// Pause (E1) — don't use useRefetch here.
export const ALERTS_INTERVAL_MS = 7000;
export const ALERTS_URL = "/api/alerts?host=all";

export const alertSchema = z.object({
  id: z.number(),
  hostId: z.string(),
  hostLabel: z.string(),
  type: z.string(),
  severity: z.string(),
  message: z.string(),
  startedAt: z.string(),
  resolvedAt: z.nullable(z.string()),
  suppressed: z.optional(z.boolean()),
});
export type AlertView = z.infer<typeof alertSchema>;
const fetchJson = getQueryFn<unknown>({ on401: "throw" });

const notQuieted = (alerts: AlertView[]) => alerts.filter((a) => !a.suppressed);

/** Open alerts on every host, plus those resolved in the last hour; not the ones in a quiet window (toasts, badges). */
export const useAlerts = () => useAlertFeed(notQuieted);
/** The same, quieted alerts included (the Alerts page lists them). */
export const useAllAlerts = () => useAlertFeed();

function useAlertFeed(select?: (alerts: AlertView[]) => AlertView[]) {
  const live = useLive("local", ALERTS_URL, true);
  return useQuery<AlertView[]>({
    queryKey: [ALERTS_URL],
    queryFn: async (ctx) => z.array(alertSchema).parse(await fetchJson(ctx)),
    ...(select ? { select } : {}),
    refetchInterval: live ? false : ALERTS_INTERVAL_MS,
  });
}

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "?" : formatClock(d.getTime());
};
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "pi-media: offline since 08:12", "pi-media: temperature above 70 °C (75.0 °C)". */
export function alertText(a: AlertView): string {
  if (a.type === "offline") return `${a.hostLabel}: offline since ${hhmm(a.startedAt)}`;
  // "vps-west: edge-mail-listener (user) is inactive since 16:26"
  if (a.type.startsWith("service:")) return `${a.hostLabel}: ${a.message} since ${hhmm(a.startedAt)}`;
  return `${a.hostLabel}: ${lowerFirst(a.message)}`;
}

/** "pi-media: back online", "pi-media: temperature back to normal". */
export function resolvedText(a: AlertView): string {
  if (a.type === "offline") return `${a.hostLabel}: back online`;
  if (a.type === "temperature") return `${a.hostLabel}: temperature back to normal`;
  if (a.type.startsWith("service:")) return `${a.hostLabel}: ${a.message.replace(/ is [^ ]+( [^ ]+)?$/, "")} is running again`;
  return `${a.hostLabel}: resolved`;
}
