// Shared aligned cadence timers (WP5): widgets sharing the same effective poll
// interval subscribe to one setInterval tick instead of scattered timers, so
// requests fire in aligned batches and TanStack Query dedupes identical keys.
import { useEffect, useRef } from "react";

type Bucket = {
  timer: ReturnType<typeof setInterval>;
  subs: Set<() => void>;
};

const buckets = new Map<number, Bucket>();

function subscribeTick(intervalMs: number, cb: () => void): () => void {
  let bucket = buckets.get(intervalMs);
  if (!bucket) {
    const subs = new Set<() => void>();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      for (const fn of subs) fn();
    }, intervalMs);
    bucket = { timer, subs };
    buckets.set(intervalMs, bucket);
  }
  bucket.subs.add(cb);
  return () => {
    const current = buckets.get(intervalMs);
    if (!current) return;
    current.subs.delete(cb);
    if (current.subs.size === 0) {
      clearInterval(current.timer);
      buckets.delete(intervalMs);
    }
  };
}

/** Invoke `onTick` on the shared timer for `intervalMs` (disabled when `false` or `<= 0`). */
export function useAlignedTick(intervalMs: number | false, onTick: () => void) {
  const cbRef = useRef(onTick);
  useEffect(() => {
    cbRef.current = onTick;
  }, [onTick]);

  useEffect(() => {
    if (intervalMs === false || intervalMs <= 0) return;
    return subscribeTick(intervalMs, () => cbRef.current());
  }, [intervalMs]);
}

/** Tests only: inspect active shared timer bucket count. */
export function activeTickBucketCount(): number {
  return buckets.size;
}
