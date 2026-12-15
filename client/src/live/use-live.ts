import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { liveTopicOfUrl } from "@shared/live-topics";
import type { LiveClient } from "./live-client";

/** null outside the signed-in app (/demo, tests): everything polls. */
export const LiveCtx = createContext<LiveClient | null>(null);
const never = () => () => {};

/**
 * Is the live channel delivering `url` for this host right now? While it is,
 * the caller must not poll. `wanted`: the value is on screen and not paused.
 */
export function useLive(hostId: string, url: string, wanted: boolean): boolean {
  const client = useContext(LiveCtx);
  const topic = liveTopicOfUrl(url);
  const healthy = useSyncExternalStore(client?.subscribe ?? never, () => client?.healthy() ?? false);
  useEffect(() => {
    if (client && topic && wanted) return client.want(hostId, topic);
  }, [client, topic, hostId, wanted]);
  return healthy && wanted && topic !== undefined;
}
