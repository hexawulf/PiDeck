import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { getQueryFn } from "@/lib/queryClient";
import { useRefetch } from "@/hooks/useRefetch";
import { useLive } from "@/live/use-live";
import { isLocalHost, LOCAL_HOST } from "./host-path";

// Which host the current page shows, from the URL (App.tsx): /dashboard …
// is the hub itself ("local"), /h/:hostId/<tab> a remote agent. Every
// per-host query builds its path with apiPath(host.id, …) and puts the host
// id in its query key, so caches never mix hosts.

export const hostSummarySchema = z.strictObject({
    id: z.string(),
    label: z.string(),
    local: z.boolean(),
    status: z.enum(["online", "offline", "auth-error", "version-mismatch"]),
    version: z.nullable(z.string()),
    lastSeen: z.nullable(z.string()),
    /** "unsupported" = agent < 2.5: no history until it's updated (amber). Optional: a 2.4 hub doesn't send it. */
    history: z.optional(z.enum(["ok", "unsupported", "unknown"])),
    /** The agent serves remote logs (2.6+, PIDECK_AGENT_LOGS=on): the Logs tab shows for it. Optional: older hubs don't send it. */
    logs: z.optional(z.boolean()),
    /** The agent serves /api/services (2.8+): the Services card; older agents show "update the agent". */
    services: z.optional(z.boolean()),
    /** Switched off now and then (PIDECK_WORKSTATIONS): offline is normal. */
    workstation: z.optional(z.boolean()),
    /** Synthetic fixture agent (PIDECK_AGENT_FIXTURE). */
    fixture: z.optional(z.boolean()),
    /** Protocol and individual read-only capabilities (absent on older hubs). */
    protocolVersion: z.optional(z.nullable(z.number().check(z.int(), z.positive()))),
    capabilities: z.optional(z.object({ sample: z.boolean(), logs: z.boolean(), services: z.boolean(), paths: z.boolean() })),
    platform: z.optional(z.object({ os: z.nullable(z.string()), kernel: z.nullable(z.string()), architecture: z.nullable(z.string()) })),
  });
export const hostsSchema = z.array(hostSummarySchema);
export type HostSummary = z.infer<typeof hostSummarySchema>;

export type HostCtx = { id: string; isLocal: boolean };
const LOCAL: HostCtx = { id: LOCAL_HOST, isLocal: true };
const Ctx = createContext<HostCtx>(LOCAL);

export function HostProvider({ hostId, children }: { hostId: string; children: ReactNode }) {
  const value = useMemo(() => ({ id: hostId, isLocal: isLocalHost(hostId) }), [hostId]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useHost = () => useContext(Ctx);

export const HOSTS_KEY = ["/api/hosts"] as const;
const fetchJson = getQueryFn<unknown>({ on401: "throw" });

/** The hub's host list (local first), polled every 30 s (plan › UI). */
export function useHosts() {
  const interval = useRefetch(30_000);
  const live = useLive(LOCAL_HOST, HOSTS_KEY[0], interval !== false);
  return useQuery<HostSummary[], Error>({
    queryKey: HOSTS_KEY,
    queryFn: async (ctx) => hostsSchema.parse(await fetchJson(ctx)),
    refetchInterval: live ? false : interval,
    staleTime: 10_000,
  });
}

/** The summary for one host id (undefined while loading or when unknown). */
export function useHostSummary(hostId: string): HostSummary | undefined {
  const { data } = useHosts();
  return data?.find((h) => h.id === hostId);
}
