// A cap on log lines that anyone can cause without signing in (refused or
// malformed requests), per client and in total, so they cannot fill the disk.
const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;

export type LogBudget = (key: string) => boolean;

export function createLogBudget({
  perKey = 10,
  total = 60,
  windowMs = WINDOW_MS,
  now = Date.now,
}: { perKey?: number; total?: number; windowMs?: number; now?: () => number } = {}): LogBudget {
  let counts = new Map<string, number>();
  let used = 0;
  let reset = -Infinity;
  return (key) => {
    const t = now();
    if (t >= reset) {
      counts = new Map();
      used = 0;
      reset = t + windowMs;
    }
    const n = (counts.get(key) ?? 0) + 1;
    if (counts.has(key) || counts.size < MAX_KEYS) counts.set(key, n);
    if (n > perKey || used >= total) return false;
    used += 1;
    return true;
  };
}
