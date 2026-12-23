// The hub side of GET /api/stream (S3): who is watching what, and one shared
// read per (host, topic) however many tabs show it.
//
//   tab A ─┐                       ┌─ "update" (the value changed for this tab)
//   tab B ─┼─► feed(host, topic) ──┤
//   tab C ─┘     one read per tick └─ "same"   (checked again, no change)
//
//   - No watchers → the feed stops before its next read.
//   - A tab on Slow gets every fifth tick; it never slows the others down.
//   - An offline host backs off to one read a minute; the first topic that
//     answers again wakes the host's other topics.
//   - Every client is pinged every 25 s and its session re-checked at the same
//     time, so a signed-out session loses its stream within 25 s at worst
//     (logout and password change end it at once).
// No Express and no database here: the route passes both in.
import { LIVE_PING_MS, liveTopicSpec, type LiveTopic } from "@shared/live-topics";
import { sanitizeLogValue } from "./log-sanitize";

export type LiveAnswer = { status: number; body: unknown };
export type LiveSink = {
  write(chunk: string): void;
  /** Bytes the socket hasn't taken yet. */
  pending(): number;
  end(): void;
};
type Sub = { client: Client; ms: number; due: number; version: number };
type Client = { sid: string; sink: LiveSink; timer: ReturnType<typeof setInterval>; leave: () => void };
type Feed = {
  host: string;
  topic: LiveTopic;
  subs: Set<Sub>;
  timer: ReturnType<typeof setTimeout> | null;
  reading: boolean;
  /** Offline answers in a row (backoff). */
  offline: number;
  /** The newest value, already encoded; `version` moves only when it changes. */
  last: { at: number; data: string; version: number } | null;
};

export const MAX_STREAMS_PER_SESSION = 4;
const MAX_STREAMS = 100;
export const MAX_PENDING_BYTES = 1024 * 1024;
const OFFLINE_MAX_MS = 60_000;
const READ_TIMEOUT_MS = 30_000; // the reads have their own, shorter limits; this only frees a hung feed

const sseEvent = (event: string, data: string) => `event: ${event}\ndata: ${data}\n\n`;

export function createLiveChannel({
  read,
  now = Date.now,
  pingMs = LIVE_PING_MS,
  log = (line: string) => console.error(line),
}: {
  read: (host: string, topic: LiveTopic) => Promise<LiveAnswer>;
  now?: () => number;
  pingMs?: number;
  log?: (line: string) => void;
}) {
  const feeds = new Map<string, Feed>();
  const clients = new Set<Client>();
  let closing = false;

  function send(client: Client, chunk: string) {
    if (!clients.has(client)) return;
    // A reader this far behind is stuck. It gets dropped and reconnects to current values.
    if (client.sink.pending() > MAX_PENDING_BYTES) return client.leave();
    client.sink.write(chunk);
  }

  function deliver(feed: Feed, sub: Sub) {
    const { last } = feed;
    if (!last) return;
    const changed = sub.version !== last.version;
    sub.version = last.version;
    sub.due = last.at + sub.ms;
    send(sub.client, changed ? sseEvent("update", last.data) : sseEvent("same", JSON.stringify({ t: feed.topic })));
  }

  function drop(feed: Feed) {
    if (feed.timer) clearTimeout(feed.timer);
    feeds.delete(`${feed.host}|${feed.topic}`);
  }

  function schedule(feed: Feed) {
    if (feed.timer) clearTimeout(feed.timer);
    feed.timer = null;
    if (feed.reading) return; // run() schedules when it is done
    if (feed.subs.size === 0) return drop(feed);
    const due = Math.min(...[...feed.subs].map((s) => s.due));
    const backoff = feed.offline ? Math.min(OFFLINE_MAX_MS, liveTopicSpec(feed.topic).ms * 2 ** feed.offline) : 0;
    // due 0 = a tab that has no value yet: it doesn't wait out the backoff.
    const at = due === 0 ? 0 : Math.max(due, backoff ? (feed.last?.at ?? 0) + backoff : 0);
    feed.timer = setTimeout(() => (feed.subs.size ? start(feed) : drop(feed)), Math.max(0, at - now()));
    feed.timer.unref?.();
  }

  /** run() must never reject: an unhandled rejection ends the process. */
  function start(feed: Feed) {
    run(feed).catch((error: unknown) => {
      log(`[live] ${feed.topic} stopped: ${sanitizeLogValue(error instanceof Error ? error.message : "unknown", 200)}`);
      feed.reading = false;
      drop(feed);
    });
  }

  async function run(feed: Feed) {
    if (feed.reading) return;
    feed.reading = true;
    if (feed.timer) clearTimeout(feed.timer);
    feed.timer = null;
    const at = now();
    let guard: ReturnType<typeof setTimeout> | undefined;
    let answer: LiveAnswer;
    let data: string;
    const encode = (a: LiveAnswer) => JSON.stringify({ t: feed.topic, s: a.status, b: a.body ?? null });
    try {
      answer = await Promise.race([
        read(feed.host, feed.topic),
        new Promise<LiveAnswer>((resolve) => {
          guard = setTimeout(() => resolve({ status: 504, body: { timeout: true, host: feed.host } }), READ_TIMEOUT_MS);
          guard.unref?.();
        }),
      ]);
      data = encode(answer); // inside the try: a body nested too deeply to encode throws
    } catch (error) {
      log(`[live] ${feed.topic} failed: ${sanitizeLogValue(error instanceof Error ? error.message : "unknown", 200)}`);
      answer = { status: 500, body: { message: "Failed to read this metric" } };
      data = encode(answer);
    } finally {
      clearTimeout(guard);
    }
    feed.last = { at, data, version: (feed.last?.version ?? 0) + (feed.last?.data === data ? 0 : 1) };
    const offline = answer.status === 502 && (answer.body as { offline?: unknown } | null)?.offline === true;
    feed.offline = offline ? Math.min(feed.offline + 1, 5) : 0;
    feed.reading = false;
    // Half a second of slack, so a tab whose turn is "now" doesn't wait a whole extra tick.
    for (const sub of [...feed.subs]) if (sub.due <= now() + 500) deliver(feed, sub);
    if (answer.status === 200) {
      for (const other of feeds.values()) if (other.host === feed.host && other.offline && other.subs.size) start(other);
    }
    schedule(feed);
  }

  return {
    /** Why a new stream can't open, or null. */
    refusal(sid: string): { status: number; message: string } | null {
      if (closing) return { status: 503, message: "Restarting" };
      if (clients.size >= MAX_STREAMS) return { status: 503, message: "Too many live streams" };
      let mine = 0;
      for (const c of clients) if (c.sid === sid) mine++;
      return mine >= MAX_STREAMS_PER_SESSION ? { status: 429, message: "Too many live streams for this session" } : null;
    },

    /** Start pushing. Returns the function that ends the stream (safe to call twice). */
    open(
      sink: LiveSink,
      { sid, host, topics, factor, sessionOk }: { sid: string; host: string; topics: readonly LiveTopic[]; factor: number; sessionOk: () => Promise<boolean> },
    ): () => void {
      const mine: { feed: Feed; sub: Sub }[] = [];
      const client: Client = {
        sid,
        sink,
        timer: setInterval(() => {
          send(client, sseEvent("ping", "{}"));
          void sessionOk().catch(() => false).then((ok) => { if (!ok) client.leave(); });
        }, pingMs),
        leave: () => {
          if (!clients.delete(client)) return;
          clearInterval(client.timer);
          // A feed without watchers stops at its next turn: a tab that only
          // changed its topics is back by then and gets the value it has.
          for (const { feed, sub } of mine) feed.subs.delete(sub);
          sink.end();
        },
      };
      client.timer.unref?.();
      clients.add(client);
      send(client, sseEvent("ready", "{}"));
      for (const topic of topics) {
        if (!clients.has(client)) break; // dropped while being greeted
        const spec = liveTopicSpec(topic);
        const on = spec.scope === "hub" ? "local" : host; // hub topics: one feed, whatever host the page shows
        const key = `${on}|${topic}`;
        let feed = feeds.get(key);
        if (!feed) feeds.set(key, (feed = { host: on, topic, subs: new Set(), timer: null, reading: false, offline: 0, last: null }));
        const sub: Sub = { client, ms: spec.fixed ? spec.ms : spec.ms * factor, due: 0, version: 0 };
        feed.subs.add(sub);
        mine.push({ feed, sub });
        if (feed.last && now() - feed.last.at < spec.ms) deliver(feed, sub); // fresh enough: no extra read
        schedule(feed);
      }
      return client.leave;
    },

    /** Logout: this session's streams end now. */
    closeSession(sid: string) {
      for (const c of [...clients]) if (c.sid === sid) c.leave();
    },
    /** Password change: every session but the caller's is gone, and the caller has a new id. */
    closeAll() {
      for (const c of [...clients]) c.leave();
    },
    /** SIGTERM: end the streams so server.close() can finish, and open no new ones. */
    shutdown() {
      closing = true;
      for (const c of [...clients]) c.leave();
    },
    stats: () => ({ clients: clients.size, feeds: feeds.size }),
  };
}

export type LiveChannel = ReturnType<typeof createLiveChannel>;
