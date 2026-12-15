import { useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { liveTopicSpec, liveTopicUrl, type LiveTopic } from "@shared/live-topics";
import { AUTH_QUERY_KEY, withPushedAnswer } from "@/lib/queryClient";
import { useRefreshPrefs } from "@/prefs/refresh-context";
import { widgetQueryKey } from "@/widgets/useWidgetQuery";
import { createLiveClient, type Pushed } from "./live-client";
import { LiveCtx } from "./use-live";

// A stream never extends its session, and with it open a page like All hosts
// makes no other request, so a wall display would be signed out after a day.
// This keeps what polling did: a visible page stays signed in (up to
// PIDECK_SESSION_MAX_DAYS).
const KEEP_SIGNED_IN_MS = 10 * 60_000;

/**
 * Show a pushed value through the query's own queryFn, as if its GET had just
 * answered: same schema check, same error cards, same cache entry.
 */
export function pushToQuery(qc: QueryClient, hostId: string, topic: LiveTopic, value: Pushed) {
  const url = liveTopicUrl(topic);
  const queryKey = liveTopicSpec(topic).scope === "hub" ? [url] : widgetQueryKey(hostId, url);
  if (qc.getQueryState(queryKey)?.fetchStatus !== "idle") return; // no such query, or a real request is about to answer
  withPushedAnswer(queryKey[0], value, () => void qc.refetchQueries({ queryKey, exact: true, type: "active" }));
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [client] = useState(() => createLiveClient({ push: (host, topic, value) => pushToQuery(qc, host, topic, value) }));
  useEffect(() => {
    client.start();
    const keep = setInterval(() => {
      if (document.visibilityState !== "hidden") void qc.invalidateQueries({ queryKey: AUTH_QUERY_KEY });
    }, KEEP_SIGNED_IN_MS);
    return () => {
      clearInterval(keep);
      client.stop();
    };
  }, [client, qc]);
  return <LiveCtx.Provider value={client}>{children}</LiveCtx.Provider>;
}

/** Tells the stream the header's refresh speed (inside UiPrefsProvider). */
export function LiveSpeed() {
  const client = useContext(LiveCtx);
  const { speed } = useRefreshPrefs();
  useEffect(() => client?.setSpeed(speed), [client, speed]);
  return null;
}
