// "Offline since 25 Dec 2026, 08:12 · 3 h 5 min" for a workstation that is
// switched off. The duration keeps counting while the page is open.
import { useNow } from "@/hooks/use-now";
import { formatDuration, formatStamp } from "@/lib/format";

/** null = the hub has not seen the host since it was added. */
export function offlineSinceText(lastSeen: string | null, now: number): string {
  const since = lastSeen ? Date.parse(lastSeen) : NaN;
  if (!Number.isFinite(since)) return "Offline, not seen yet";
  return `Offline since ${formatStamp(new Date(since).toISOString())} · ${formatDuration(Math.max(0, now - since))}`;
}

export function OfflineSince({ lastSeen }: { lastSeen: string | null }) {
  const now = useNow(10_000);
  return <span className="tabular-nums" data-testid="offline-since">{offlineSinceText(lastSeen, now)}</span>;
}
