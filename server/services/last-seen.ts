// After a hub restart: when was each host last up? The newest history row says it
// to the minute. A host that was off for longer than the raw history is kept
// (PIDECK_HISTORY_HOURS) is still in the hourly rollups: then the end of its last hour.
import type { HostHub } from "../hosts";
import type { HistoryStore } from "./history";
import type { RollupStore } from "./rollups";

export async function seedLastSeen(
  hub: HostHub,
  history: Pick<HistoryStore, "latestPerHost">,
  rollups: Partial<Pick<RollupStore, "latestHours">>,
  now: number,
): Promise<void> {
  for (const [id, p] of await history.latestPerHost()) hub.seedLastSeen(id, Date.parse(p.timestamp));
  const unseen = hub.entries().filter((h) => hub.lastSeenAt(h.id) === null);
  if (!unseen.length || !rollups.latestHours) return;
  const hours = await rollups.latestHours().catch(() => new Map<string, Date>());
  for (const { id } of unseen) {
    const hour = hours.get(id);
    if (hour) hub.seedLastSeen(id, Math.min(hour.getTime() + 3_600_000, now));
  }
}
