// The hub's own journald units and Docker containers in its Logs tab (4.1),
// read by the same code and turned on by the same settings as on an agent.
// Off until PIDECK_AGENT_LOGS=on. A request names an id from this list; what
// journalctl and Docker are asked comes from the settings alone.
import { createLineRedactor, MAX_PEM_LINES, openKeyBefore, RAW_LINE_CHARS } from "./agent-logs/redact";
import { agentLogConfig, listSources, MAX_ANSWER_BYTES, readRaw, readSource, SourceError, type AgentLogConfig, type Deps } from "./agent-logs/sources";
import { mac, type FollowResult } from "./log-follow";
import { LogReadError } from "./log-reader";

/** What the Logs tab lists for a source that isn't a file. */
export type SourceItem = { id: string; name: string; label: string; path: ""; size: 0; mtime: string; source: "journal" | "docker"; unreadable?: string };

export const MAX_SOURCE_LINES = 2000;
const LIST_CACHE_MS = 10_000;
/** Lines that tell where the last answer ended. */
const ANCHOR_LINES = 50;

/** The hints are written for an agent; here the hub reads by itself. */
const forHub = (hint: string) => hint.replace("the agent user", "PiDeck's user").replace("the agent", "PiDeck");
const asReadError = (err: unknown): never => {
  throw err instanceof SourceError ? new LogReadError(err.status, forHub(err.message)) : err;
};
/** Raw text looked at for one follow answer, newest first: more than an answer can hold, and quick to redact. */
const MAX_FOLLOW_CHARS = 4 * MAX_ANSWER_BYTES;
const hash = (hashes: readonly string[]) => mac(hashes.join());

function newest(raw: readonly string[]): string[] {
  let from = raw.length;
  for (let chars = 0; from > 0 && (chars += Math.min(raw[from - 1].length, RAW_LINE_CHARS + 1)) <= MAX_FOLLOW_CHARS; ) from--;
  const begin = openKeyBefore(raw.slice(0, from)); // else its lines wouldn't be known as a key's
  return [...(begin === undefined ? [] : [begin]), ...raw.slice(from)].map((l) => l.slice(0, RAW_LINE_CHARS + 1)); // the redactor cuts there too
}

export function createHubSources(cfg: AgentLogConfig, deps: Deps = {}) {
  // Files have their own list on the hub (services/host-logs.ts).
  const own: AgentLogConfig = { ...cfg, files: [] };
  const any = cfg.enabled && (cfg.journal.length > 0 || cfg.docker.enabled);
  let cache: { at: number; items: Promise<SourceItem[]> } | null = null;

  async function load(): Promise<SourceItem[]> {
    const { sources, docker } = await listSources(own, deps);
    const items = sources.map((s): SourceItem => ({
      id: s.id, name: s.label, label: s.state && s.state !== "running" ? `${s.label} (${s.state})` : s.label,
      path: "", size: 0, mtime: s.mtime ?? "", source: s.kind === "docker" ? "docker" : "journal",
      ...(s.readable ? {} : { unreadable: forHub(s.hint ?? "Can't read this source.") }),
    }));
    if (docker.enabled && !docker.reachable) items.push({ id: "docker_", name: "Docker", label: "Docker", path: "", size: 0, mtime: "", source: "docker", unreadable: forHub(docker.hint ?? "Docker not reachable.") });
    return items;
  }

  return {
    /** Is this the id of a source here? Only asked for ids that aren't a file's. */
    has: (id: string): boolean => any && (cfg.journal.some((j) => j.id === id) || (cfg.docker.enabled && id.startsWith("docker_"))),

    async list(): Promise<SourceItem[]> {
      if (!any) return [];
      const now = Date.now();
      if (!cache || now - cache.at > LIST_CACHE_MS) cache = { at: now, items: load().catch(() => []) };
      return cache.items;
    },

    tail: (id: string, lines: number, filter: string | undefined) => readSource(own, id, Math.min(lines, MAX_SOURCE_LINES), filter, deps).catch(asReadError),

    /**
     * As followLog(), for sources without positions: the last lines are read
     * each time, and only what comes after the ones already sent goes out. The
     * cursor holds hashes of those lines, nothing that is used to read.
     */
    async follow(id: string, after: string | undefined, n: number): Promise<FollowResult> {
      // Further back than is shown: the BEGIN of a key may stand there.
      const wanted = Math.min(n + MAX_PEM_LINES, MAX_SOURCE_LINES);
      const show = Math.min(n, MAX_SOURCE_LINES);
      const read = await readRaw(own, id, wanted, deps).catch(asReadError);
      const raw = newest(read.raw);
      const truncated = read.truncated || raw.length < read.raw.length;
      const hashes = raw.map(mac); // each line once: the search below compares short texts
      const [anchor = "", length = "0", whole = ""] = after?.split(".") ?? [];
      const now = hash(hashes);
      if (after !== undefined && whole === now) return { lines: [], pending: 0, unchanged: true, restarted: null, truncated: false, cursor: after };
      const redactor = createLineRedactor();
      const final = redactor.push(raw);
      const open = redactor.end({ hideOpen: true });
      const last = hashes.slice(Math.max(final.length - ANCHOR_LINES, 0), final.length);
      const cursor = `${hash(last)}.${last.length}.${now}`;

      const size = Number(length);
      const places: number[] = [];
      if (Number.isInteger(size) && size > 0 && size <= ANCHOR_LINES) {
        for (let end = size; end <= final.length && places.length < 2; end++) if (hash(hashes.slice(end - size, end)) === anchor) places.push(end);
      }
      // Lines without a time can repeat: if the place isn't certain, the end of the log is sent again.
      const known = after !== undefined && places.length === 1;
      let lines = [...(known ? final.slice(places[0]) : final), ...open].slice(-show);
      let bytes = 0;
      let from = lines.length;
      while (from > 0 && (bytes += Buffer.byteLength(lines[from - 1].text) + 3) <= MAX_ANSWER_BYTES) from--;
      lines = lines.slice(from);
      return {
        lines, pending: Math.min(open.length, lines.length), unchanged: false, cursor,
        restarted: after === undefined || known ? null : (read.raw.length >= wanted || truncated) && places.length === 0 && size > 0 ? "behind" : "expired",
        truncated: truncated || from > 0 || (!known && raw.length > lines.length),
      };
    },
  };
}

export const hubSources = createHubSources(agentLogConfig());
