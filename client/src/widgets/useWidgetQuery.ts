import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { getQueryFn } from "@/lib/queryClient";
import { useRefetch } from "@/hooks/useRefetch";
import { useAlignedTick } from "@/hooks/useAlignedTick";
import { HOSTS_KEY, useHost, type HostSummary } from "@/hosts/HostProvider";
import { apiPath, hostProblemOf, LOCAL_HOST } from "@/hosts/host-path";
import { useIsEditing } from "@/prefs/UiPrefsProvider";
import { useLive } from "@/live/use-live";
import { useWidgetVisible } from "./visibility";

const fetchJson = getQueryFn<unknown>({ on401: "throw" });

/** Query key for `url` on a host: [request path, host id]. The default queryFn fetches key[0]. */
export const widgetQueryKey = (hostId: string, url: string) => [apiPath(hostId, url), hostId] as const;

export const OFFLINE_BACKOFF_MAX_MS = 60_000;

/**
 * Effective poll interval (WP5):
 *  - `false` when paused (`baseInterval === false`) or scrolled out of view (`!visible`)
 *  - backs off toward 60 s while a remote host reports offline, resuming immediately on reconnect
 */
export function effectivePollInterval(
  baseInterval: number | false,
  visible: boolean,
  hostOffline: boolean,
  failureCount = 0,
): number | false {
  if (baseInterval === false || !visible) return false;
  if (!hostOffline) return baseInterval;
  const stepped = baseInterval * Math.pow(2, Math.max(1, failureCount));
  return Math.min(OFFLINE_BACKOFF_MAX_MS, Math.max(baseInterval, stepped));
}

/** The response arrived but did not match the widget's schema. */
export class UnexpectedDataError extends Error {
  constructor(url: string, readonly issues: z.ZodIssue[]) {
    super(
      `${url}: ` +
        issues
          .slice(0, 3)
          .map((i) => `${i.path.join(".") || "(root)"} ${i.message}`)
          .join("; "),
    );
    this.name = "UnexpectedDataError";
  }
}

/**
 * Poll `url` on the current host (useHost) every `baseMs` (scaled by the
 * header speed, off while paused — see useRefetch) and validate with
 * `schema`. Key is `[apiPath(host, url), host]`: every widget reading the
 * same endpoint on the same host shares one request, and hosts never share
 * a cache entry. `scope: "hub"` always asks the hub itself (history, which
 * only the hub records).
 *
 * WP5 efficiency:
 *  - Off-screen widgets pause steady-state polling (IntersectionObserver) and
 *    refresh if stale when scrolled back into view.
 *  - Offline remote hosts back off up to 60 s and resume immediately on reconnect.
 *  - Widgets sharing the same effective cadence share one aligned tick, and
 *    TanStack Query dedupes concurrent fetches of the same key.
 *  - While the live channel delivers this value (S3) there is no polling at all.
 */
export function useWidgetQuery<S extends z.ZodType>(
  url: string,
  baseMs: number | false,
  schema: S,
  { scope = "host" }: { scope?: "host" | "hub" } = {},
) {
  const baseInterval = useRefetch(baseMs);
  const host = useHost();
  const visible = useWidgetVisible();
  const editing = useIsEditing();
  const qc = useQueryClient();
  const hostId = scope === "hub" ? LOCAL_HOST : host.id;
  const queryKey = widgetQueryKey(hostId, url);

  const query = useQuery<z.infer<S>, Error>({
    queryKey,
    queryFn: async (ctx) => {
      const raw = await fetchJson(ctx);
      const parsed = schema.safeParse(raw);
      if (!parsed.success) throw new UnexpectedDataError(url, parsed.error.issues);
      return parsed.data;
    },
    refetchInterval: false,
  });

  const cachedHosts = qc.getQueryData<HostSummary[]>(HOSTS_KEY);
  const hostSummary = cachedHosts?.find((h) => h.id === host.id);
  const isOffline =
    scope === "host" &&
    !host.isLocal &&
    (hostSummary?.status === "offline" || hostProblemOf(query.error)?.kind === "offline");

  const active = visible || editing;
  const live = useLive(hostId, url, active && baseInterval !== false);
  const polling = active && !live;
  const pollMs = effectivePollInterval(baseInterval, polling, isOffline, query.failureCount);

  // Shared aligned cadence tick: refetch only if no identical query is already in flight
  // and the cached data is older than 80% of the cadence (dedupes multiple widgets sharing one endpoint).
  const keyStr = queryKey[0];
  useAlignedTick(pollMs, () => {
    const state = qc.getQueryState(queryKey);
    if (state?.fetchStatus === "fetching") return;
    const lastUpdated = Math.max(state?.dataUpdatedAt ?? 0, state?.errorUpdatedAt ?? 0);
    if (typeof pollMs === "number" && lastUpdated > 0 && Date.now() - lastUpdated < pollMs * 0.8) {
      return;
    }
    void qc.refetchQueries({ queryKey, exact: true, type: "active" });
  });

  // On mount (e.g. re-shown after being hidden), when scrolling back into view or
  // when the live channel drops, refresh immediately if cached data is older than
  // the widget's cadence.
  const wasPolling = useRef(false);
  useEffect(() => {
    const prev = wasPolling.current;
    wasPolling.current = polling;
    if (!prev && polling && typeof baseInterval === "number") {
      const state = qc.getQueryState([keyStr, hostId]);
      if (state?.fetchStatus === "fetching") return;
      if (state?.dataUpdatedAt && Date.now() - state.dataUpdatedAt >= baseInterval) {
        void qc.refetchQueries({ queryKey: [keyStr, hostId], exact: true, type: "active" });
      }
    }
  }, [polling, baseInterval, qc, keyStr, hostId]);

  return query;
}

/** A short line for the card plus the raw text for the "details" disclosure. */
export function describeError(error: unknown): { summary: string; details: string } {
  const details = error instanceof Error ? error.message : String(error);
  if (error instanceof UnexpectedDataError) return { summary: "Unexpected data from the server", details };
  const status = Number(/^(\d{3}):/.exec(details)?.[1]);
  if (status === 401) return { summary: "Session expired — sign in again", details };
  if (status === 404) return { summary: "Not available on this host", details };
  if (status >= 500) return { summary: "The server couldn't read this metric", details };
  if (error instanceof TypeError) return { summary: "Server unreachable", details };
  return { summary: "Couldn't load data", details };
}
