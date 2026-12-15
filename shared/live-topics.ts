// What GET /api/stream can push (S3), shared by the hub and the browser.
// A topic is the API path without "/api/". `ms` is the cadence the hub reads
// it at and must equal the polling interval of the hook that shows it
// (tests/unit/live-topics.test.ts). `scope: "host"` topics are read on the
// host the page shows, `scope: "hub"` ones always on the hub.
// Not here on purpose: history (large, changes once a minute) and logs.
export type LiveTopicSpec = {
  ms: number;
  scope: "host" | "hub";
  /** The query's URL when it isn't just /api/<topic>. */
  url?: string;
  /** Ignores Relaxed/Slow: alert toasts must not arrive later (E1). */
  fixed?: boolean;
};

export const LIVE_TOPICS = {
  "system/info": { ms: 5_000, scope: "host" },
  "metrics/cpu-freq": { ms: 5_000, scope: "host" },
  "metrics/ram": { ms: 10_000, scope: "host" },
  "metrics/swap": { ms: 10_000, scope: "host" },
  "metrics/filesystems": { ms: 10_000, scope: "host" },
  "metrics/thermal-zones": { ms: 10_000, scope: "host" },
  "metrics/power-status": { ms: 10_000, scope: "host" },
  "metrics/nvme": { ms: 10_000, scope: "host" },
  "metrics/mounts": { ms: 15_000, scope: "host" },
  "metrics/ip-config": { ms: 30_000, scope: "host" },
  "metrics/listening-ports": { ms: 30_000, scope: "host" },
  "metrics/firewall-status": { ms: 30_000, scope: "host" },
  "docker/containers": { ms: 10_000, scope: "host" },
  "pm2/processes": { ms: 10_000, scope: "host" },
  services: { ms: 15_000, scope: "host" },
  hosts: { ms: 30_000, scope: "hub" },
  overview: { ms: 15_000, scope: "hub" },
  alerts: { ms: 7_000, scope: "hub", url: "/api/alerts?host=all", fixed: true },
} as const satisfies Record<string, LiveTopicSpec>;

export type LiveTopic = keyof typeof LIVE_TOPICS;
export const liveTopicSpec = (topic: LiveTopic): LiveTopicSpec => LIVE_TOPICS[topic];
export const isLiveTopic = (s: string): s is LiveTopic => Object.hasOwn(LIVE_TOPICS, s);
export const liveTopicUrl = (topic: LiveTopic): string => liveTopicSpec(topic).url ?? `/api/${topic}`;

const BY_URL = new Map((Object.keys(LIVE_TOPICS) as LiveTopic[]).map((t) => [liveTopicUrl(t), t]));
export const liveTopicOfUrl = (url: string): LiveTopic | undefined => BY_URL.get(url);

/** The header's refresh speed as a multiple of `ms`. */
export const LIVE_SPEEDS = { live: 1, relaxed: 2, slow: 5 } as const;
export type LiveSpeed = keyof typeof LIVE_SPEEDS;
export const isLiveSpeed = (s: string): s is LiveSpeed => Object.hasOwn(LIVE_SPEEDS, s);

/** The hub sends a ping this often; the browser gives up on a silent stream after 60 s. */
export const LIVE_PING_MS = 25_000;
