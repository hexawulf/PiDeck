// Overview model for the All hosts page: response schemas, the query hook.
import { useQuery } from "@tanstack/react-query";
import { z } from "@shared/zod";
import { getQueryFn } from "@/lib/queryClient";
import { useRefetch } from "@/hooks/useRefetch";
import { alertSchema } from "@/hooks/use-alerts";
import { hostSummarySchema } from "@/hosts/HostProvider";

const num = z.number().nullable();
export const alertPolicyClientSchema = z.object({
  temperatureThreshold: z.number().int(), temperatureResolveAt: z.number().int(), temperatureOpenSamples: z.number().int(),
  diskThreshold: z.number().int(), diskResolveAt: z.number().int(), diskOpenSamples: z.number().int(),
});
export const inventoryClientSchema = z.object({
  retentionDays: z.number(),
  hosts: z.array(z.object({
    hostId: z.string(), current: z.object({
      capturedAt: z.string(), os: z.string().nullable(), kernel: z.string().nullable(), architecture: z.string().nullable(),
      version: z.string().nullable(), protocolVersion: z.number().nullable(), capabilities: z.object({ sample: z.boolean(), logs: z.boolean(), services: z.boolean(), paths: z.boolean() }),
      services: z.array(z.object({ unit: z.string(), user: z.boolean(), listed: z.boolean() })).nullable(),
      dockerCount: z.number().nullable(), pm2Count: z.number().nullable(),
    }).nullable(), previousAt: z.string().nullable(), changedFields: z.array(z.string()),
  })),
});
export type AlertPolicyForm = z.infer<typeof alertPolicyClientSchema>;
const overviewSchema = z.object({
  generatedAt: z.string(),
  historyHours: z.number(),
  hosts: z.array(
    hostSummarySchema.extend({
      sample: z.object({ at: z.string(), cpu: num, memory: num, temperature: num, diskUsage: num, rxKBs: num, txKBs: num }).nullable(),
      cpuSparkline: z.array(z.number()).optional(),
      alerts: z.array(alertSchema),
      quietUntil: z.string().nullable().optional(),
      /** systemd units (2.8 hub): null = unknown (agent < 2.8, no systemd, not sampled yet). */
      servicesSummary: z.object({ listed: z.number(), ok: z.number(), failed: z.array(z.string()), down: z.array(z.string()) }).nullable().optional(),
    }),
  ),
});
export type HostTile = z.infer<typeof overviewSchema>["hosts"][number];
export const fetchJson = getQueryFn<unknown>({ on401: "throw" });

export function useOverview() {
  const refetchInterval = useRefetch(15_000);
  return useQuery({
    queryKey: ["/api/overview"],
    queryFn: async (ctx) => overviewSchema.parse(await fetchJson(ctx)),
    refetchInterval,
  });
}

export const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v)}%`);

