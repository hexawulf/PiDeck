/**
 * historical_metrics.timestamp is `timestamp without time zone` holding UTC
 * wall-clock time (the server inserts toISOString(); Postgres drops the Z),
 * so a zone-less value must be read as UTC, not local time.
 */
export function parseDbTimestamp(value: string): number {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const hasZone = /(Z|[+-]\d{2}(:?\d{2})?)$/.test(iso);
  return Date.parse(hasZone ? iso : `${iso}Z`);
}

/** Clock times are 24-hour everywhere. h23, not hour12: false, which prints midnight as 24:00 in some locales. */
export function formatClock(t: number): string {
  return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "24 Dec 2026, 16:05": a moment that can be months ago. */
export function formatStamp(iso: string): string {
  return new Date(iso).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "under 1 min", "12 min", "3 h 5 min", "2 d 4 h". */
export function formatDuration(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "under 1 min";
  const [d, h, m] = [Math.floor(min / 1440), Math.floor(min / 60) % 24, min % 60];
  const parts = d > 0 ? [`${d} d`, h && `${h} h`] : h > 0 ? [`${h} h`, m && `${m} min`] : [`${m} min`];
  return parts.filter(Boolean).join(" ");
}

/** Axis label for multi-day ranges: "Tue 14:00". */
export function formatDayClock(t: number): string {
  return new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** Pick one unit for a whole axis so ticks don't each carry their own. */
export function rateScale(maxKBps: number): { unit: string; divisor: number } {
  if (maxKBps >= 1024 * 1024) return { unit: "GB/s", divisor: 1024 * 1024 };
  if (maxKBps >= 1024) return { unit: "MB/s", divisor: 1024 };
  return { unit: "KB/s", divisor: 1 };
}

export function formatRate(kbps: number): string {
  const { unit, divisor } = rateScale(kbps);
  return `${formatNumber(kbps / divisor)} ${unit}`;
}

export function formatNumber(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/** MB → "512 MB" / "1.5 GB" / "2 TB". */
export function formatMB(mb: number): string {
  if (mb >= 1024 * 1024) return `${formatNumber(mb / 1024 / 1024)} TB`;
  if (mb >= 1024) return `${formatNumber(mb / 1024)} GB`;
  return `${formatNumber(mb)} MB`;
}

const UPTIME_UNITS: Record<string, string> = { year: "y", week: "w", day: "d", hour: "h", minute: "m" };

/** `uptime -p` text ("up 7 weeks, 5 days, 21 hours, 8 minutes") → its two largest units ("7w 5d"); unknown text is returned trimmed. */
export function compactUptime(text: string): string {
  const parts = [...text.matchAll(/(\d+)\s+(year|week|day|hour|minute)s?/g)].map((m) => `${m[1]}${UPTIME_UNITS[m[2]]}`);
  return parts.length ? parts.slice(0, 2).join(" ") : text.replace(/^up\s+/, "").trim();
}
