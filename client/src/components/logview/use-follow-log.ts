import { useEffect } from "react";
import { clientFetch } from "@/lib/queryClient";

/** How often a followed log is asked for new lines. */
export const FOLLOW_MS = 3000;
/** Rotating a log takes it away for a moment, so one failed answer doesn't end the follow. */
const MAX_FAILURES = 3;

export type Follow = { id: string; grep: string; tail: number };
export type Followed = { lines: string[]; redacted: number; truncated: boolean; note: string | null };
type Answer = {
  lines: string[]; pending: string[]; redacted: number; pendingRedacted: number;
  unchanged: boolean; restarted: "rotated" | "shortened" | "behind" | "expired" | null; truncated: boolean; cursor: string;
};

const NOTES: Record<NonNullable<Answer["restarted"]>, string | null> = {
  rotated: "The log was rotated: these are the lines of the new file.",
  shortened: "The log was emptied and started again.",
  behind: "A lot was written at once: some lines before these are not shown.",
  expired: null, // the hub was restarted: same log, same lines
};

/** Follow a hub log: the first answer has its last lines, the next ones only what is new. */
export function useFollowLog(follow: Follow | null, onLines: (now: Followed) => void, onStop: (error: string) => void): void {
  useEffect(() => {
    if (!follow) return;
    const ctrl = new AbortController();
    let cursor: string | null = null;
    let lines: string[] = [];
    let redacted = 0;
    let truncated = false;
    let note: string | null = null;
    let failures = 0;
    let busy = false;

    const ask = async () => {
      const query = new URLSearchParams({ tail: String(follow.tail) });
      if (follow.grep) query.set("grep", follow.grep);
      if (cursor) query.set("after", cursor);
      const res = await clientFetch(`/api/hostlogs/${follow.id}/follow?${query}`, { credentials: "include", signal: ctrl.signal });
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) failures = MAX_FAILURES; // asking again won't help
        throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      }
      const answer = (await res.json()) as Answer;
      if (ctrl.signal.aborted) return;
      const first = cursor === null;
      cursor = answer.cursor;
      failures = 0;
      if (answer.unchanged) return;
      if (first || answer.restarted) {
        lines = [];
        redacted = 0;
        truncated = answer.truncated;
        note = answer.restarted && NOTES[answer.restarted];
      }
      const all = [...lines, ...answer.lines];
      lines = all.slice(-follow.tail);
      if (all.length > lines.length) truncated = true;
      redacted += answer.redacted;
      onLines({ lines: [...lines, ...answer.pending], redacted: redacted + answer.pendingRedacted, truncated, note });
    };
    const tick = async () => {
      if (busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        await ask();
      } catch (err) {
        if (!ctrl.signal.aborted && ++failures >= MAX_FAILURES) onStop(err instanceof Error ? err.message : "Failed to fetch log content");
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), FOLLOW_MS);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [follow, onLines, onStop]);
}
