// The browser side of GET /api/stream (S3). No React here.
//
//   hooks say which values are on screen ──► want("local", "metrics/ram")
//        │ one EventSource for all of them, reopened when the set changes
//        ▼
//   healthy() true  → those hooks stop polling; values arrive through push()
//   healthy() false → they poll exactly as before
//
// Healthy means "ready" arrived and something (at least a ping) came in the
// last minute. Anything else, such as a proxy that buffers the stream, a hub
// without it, a restart or a signed-out session, falls back to polling and
// tries again after 2, 4, 8 … 60 s. The stream is closed while the tab is
// hidden (plain-HTTP browsers allow six connections per site, shared by all tabs).
import { liveTopicSpec, type LiveSpeed, type LiveTopic } from "@shared/live-topics";

export type Pushed = { status: number; body: unknown };
type Source = Pick<EventSource, "addEventListener" | "close">;

export const READY_TIMEOUT_MS = 8_000;
export const SILENCE_TIMEOUT_MS = 60_000;
const ADD_DELAY_MS = 250; // a page full of widgets mounts at once
const REMOVE_DELAY_MS = 3_000; // scrolling past a widget needn't reopen the stream
const RETRY_MAX_MS = 60_000;

export function createLiveClient({
  push,
  open = (url) => new EventSource(url),
  hidden = () => document.visibilityState === "hidden",
  random = Math.random,
}: {
  push: (hostId: string, topic: LiveTopic, value: Pushed) => void;
  open?: (url: string) => Source;
  hidden?: () => boolean;
  random?: () => number;
}) {
  const wanted = new Map<string, { host: string; topic: LiveTopic; n: number }>();
  const listeners = new Set<() => void>();
  /** The newest value per topic on this connection; "same" shows it again. */
  const last = new Map<LiveTopic, Pushed>();
  let speed: LiveSpeed = "live";
  let started = false;
  let up = false;
  let source: Source | null = null;
  let sourceUrl = "";
  let attempt = 0;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let change: { at: number; timer: ReturnType<typeof setTimeout> } | undefined;

  function setUp(next: boolean) {
    if (up === next) return;
    up = next;
    for (const fn of [...listeners]) fn();
  }

  function closeSource() {
    clearTimeout(watchdog);
    source?.close();
    source = null;
    sourceUrl = "";
    last.clear();
  }

  function fail() {
    closeSource();
    setUp(false);
    clearTimeout(retry);
    const wait = Math.min(RETRY_MAX_MS, 2_000 * 2 ** attempt++) * (0.75 + random() / 2);
    retry = setTimeout(() => {
      retry = undefined;
      connect();
    }, wait);
  }

  const alive = (ms: number) => {
    clearTimeout(watchdog);
    watchdog = setTimeout(fail, ms);
  };

  /** One stream carries one host: the page's. Between two pages the newest wish wins. */
  function target(): { host: string; url: string } | null {
    const all = [...wanted.values()];
    if (all.length === 0) return null;
    const host = all.filter((w) => liveTopicSpec(w.topic).scope === "host").at(-1)?.host ?? "local";
    const topics = all.filter((w) => liveTopicSpec(w.topic).scope === "hub" || w.host === host).map((w) => w.topic);
    return { host, url: `/api/stream?host=${host}&speed=${speed}&topics=${[...new Set(topics)].sort().join(",")}` };
  }

  function connect() {
    clearTimeout(change?.timer);
    change = undefined;
    const next = started && !hidden() ? target() : null;
    if (!next) return closeSource(); // hidden or nothing to show: not a failure
    if (retry || next.url === sourceUrl) return;
    closeSource();
    let src: Source;
    try {
      src = open(next.url);
    } catch {
      return fail();
    }
    source = src;
    sourceUrl = next.url;
    alive(READY_TIMEOUT_MS);
    const on = (name: string, fn: (data: { t: LiveTopic; s: number; b: unknown }) => void) =>
      src.addEventListener(name, (e) => {
        if (source !== src) return; // a late event of a stream we already closed
        try {
          fn(JSON.parse((e as MessageEvent<string>).data));
        } catch {
          return fail();
        }
        alive(SILENCE_TIMEOUT_MS);
      });
    const show = (topic: LiveTopic) => {
      const value = last.get(topic);
      const host = liveTopicSpec(topic).scope === "hub" ? "local" : next.host;
      if (value && wanted.has(`${host}|${topic}`)) push(host, topic, value);
    };
    on("ready", () => setUp(true));
    on("ping", () => (attempt = 0)); // it lasted: the next failure starts from 2 s again
    on("same", ({ t }) => show(t));
    on("update", ({ t, s, b }) => {
      last.set(t, { status: s, body: b });
      show(t);
    });
    src.addEventListener("error", () => source === src && fail());
  }

  function changed(delay: number) {
    const at = Date.now() + delay;
    if (change && change.at <= at) return;
    clearTimeout(change?.timer);
    change = { at, timer: setTimeout(connect, delay) };
  }

  /** The tab came back, or the network did: don't sit out the backoff. */
  const wake = () => {
    clearTimeout(retry);
    retry = undefined;
    connect();
  };

  return {
    start() {
      started = true;
      document.addEventListener("visibilitychange", wake);
      window.addEventListener("online", wake);
      changed(ADD_DELAY_MS);
    },
    stop() {
      started = false;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      clearTimeout(retry);
      retry = undefined;
      connect();
      setUp(false);
    },
    healthy: () => up,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    setSpeed(next: LiveSpeed) {
      if (speed === next) return;
      speed = next;
      changed(ADD_DELAY_MS);
    },
    /** A value is on screen. Returns the function that takes it back. */
    want(hostId: string, topic: LiveTopic) {
      const host = liveTopicSpec(topic).scope === "hub" ? "local" : hostId;
      const key = `${host}|${topic}`;
      const entry = wanted.get(key) ?? { host, topic, n: 0 };
      entry.n++;
      wanted.set(key, entry);
      if (entry.n === 1) changed(ADD_DELAY_MS);
      return () => {
        if (--entry.n > 0) return;
        wanted.delete(key);
        changed(REMOVE_DELAY_MS);
      };
    },
  };
}

export type LiveClient = ReturnType<typeof createLiveClient>;
