// Pure, dependency-free deterministic PRNG and waveform helpers for shared/demo-fleet.
// Never calls Date.now() or Math.random().

export const DEFAULT_DEMO_SEED = 0x50694465; // "PiDe"

/** FNV-1a 32-bit string hash combined with a base seed. */
export function hashSeed(seed: number, salt: string): number {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < salt.length; i++) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Mulberry32 deterministic PRNG returning floats in [0, 1). */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic noise in [-1, 1] at a given integer bucket and salt. */
export function bucketNoise(seed: number, salt: string, bucket: number): number {
  const rng = createPrng(hashSeed(seed ^ (bucket * 2654435761), salt));
  return rng() * 2 - 1;
}

/** Smooth diurnal wave in [0, 1] peaking around 15:00 UTC and troughing around 03:00 UTC. */
export function diurnalWave(nowMs: number, phaseHours = 0): number {
  const hourOfDay = ((nowMs / 3_600_000) + phaseHours) % 24;
  const radians = ((hourOfDay - 9) / 24) * Math.PI * 2;
  return (Math.sin(radians) + 1) / 2;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Format uptime seconds into PiDeck's "X days, Y hours, Z minutes" format. */
export function formatDemoUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds / 60));
  const weeks = Math.floor(total / (60 * 24 * 7));
  const days = Math.floor(total / (60 * 24)) % 7;
  const hours = Math.floor(total / 60) % 24;
  const minutes = total % 60;
  const parts: string[] = [];
  if (weeks > 0) parts.push(`${weeks} ${weeks === 1 ? "week" : "weeks"}`);
  if (days > 0) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (minutes > 0 || parts.length === 0) parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
  return parts.join(", ");
}
