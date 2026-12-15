// Overview model for the All hosts page: response schemas, the query hook.
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { getQueryFn } from "@/lib/queryClient";
import { useRefetch } from "@/hooks/useRefetch";
import { useLive } from "@/live/use-live";
import { alertSchema } from "@/hooks/use-alerts";
import { hostSummarySchema } from "@/hosts/HostProvider";

const num = z.nullable(z.number());
export const alertPolicyClientSchema = z.object({
  temperatureThreshold: z.number().check(z.int()), temperatureResolveAt: z.number().check(z.int()), temperatureOpenSamples: z.number().check(z.int()),
  diskThreshold: z.number().check(z.int()), diskResolveAt: z.number().check(z.int()), diskOpenSamples: z.number().check(z.int()),
});
export const inventoryClientSchema = z.object({
  retentionDays: z.number(),
  hosts: z.array(z.object({
    hostId: z.string(), current: z.nullable(z.object({
      capturedAt: z.string(), os: z.nullable(z.string()), kernel: z.nullable(z.string()), architecture: z.nullable(z.string()),
      version: z.nullable(z.string()), protocolVersion: z.nullable(z.number()), capabilities: z.object({ sample: z.boolean(), logs: z.boolean(), services: z.boolean(), paths: z.boolean() }),
      services: z.nullable(z.array(z.object({ unit: z.string(), user: z.boolean(), listed: z.boolean() }))),
      dockerCount: z.nullable(z.number()), pm2Count: z.nullable(z.number()),
    })), previousAt: z.nullable(z.string()), changedFields: z.array(z.string()),
  })),
});
export type AlertPolicyForm = z.infer<typeof alertPolicyClientSchema>;
const overviewSchema = z.object({
  generatedAt: z.string(),
  historyHours: z.number(),
  hosts: z.array(
    z.extend(hostSummarySchema, {
      sample: z.nullable(z.object({ at: z.string(), cpu: num, memory: num, temperature: num, diskUsage: num, rxKBs: num, txKBs: num })),
      cpuSparkline: z.optional(z.array(z.number())),
      alerts: z.array(alertSchema),
      quietUntil: z.optional(z.nullable(z.string())),
      /** systemd units (2.8 hub): null = unknown (agent < 2.8, no systemd, not sampled yet). */
      servicesSummary: z.optional(z.nullable(z.object({ listed: z.number(), ok: z.number(), failed: z.array(z.string()), down: z.array(z.string()) }))),
    }),
  ),
});
export type HostTile = z.infer<typeof overviewSchema>["hosts"][number];
export const fetchJson = getQueryFn<unknown>({ on401: "throw" });

export function useOverview() {
  const interval = useRefetch(15_000);
  const live = useLive("local", "/api/overview", interval !== false);
  return useQuery({
    queryKey: ["/api/overview"],
    queryFn: async (ctx) => overviewSchema.parse(await fetchJson(ctx)),
    refetchInterval: live ? false : interval,
  });
}

export const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v)}%`);

