export * from "./egress";
export * from "./adapters";
export * from "./store";
export * from "./dispatcher";

import type { Alert } from "../alerts";
import { createNotificationDispatcher, type NotificationDispatcher } from "./dispatcher";

let singleton: NotificationDispatcher | null = null;
export function hubNotifications(): NotificationDispatcher {
  if (!singleton) singleton = createNotificationDispatcher();
  return singleton;
}

/** Once per sampler tick: the state for Kuma, then what could not be sent before, then what a quiet window held back. */
export async function notifyTick(open: Alert[], labelOf: (hostId: string) => string): Promise<void> {
  const notifications = hubNotifications();
  await Promise.all([
    notifications.pushState(open, labelOf),
    notifications.retryUndelivered(open).then(() => notifications.releaseQuieted(open, labelOf)),
  ]);
}
