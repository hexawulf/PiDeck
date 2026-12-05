export * from "./egress";
export * from "./adapters";
export * from "./store";
export * from "./dispatcher";

import { createNotificationDispatcher, type NotificationDispatcher } from "./dispatcher";

let singleton: NotificationDispatcher | null = null;
export function hubNotifications(): NotificationDispatcher {
  if (!singleton) singleton = createNotificationDispatcher();
  return singleton;
}
