// Reads a whole log file, plain or .gz, as a stream (4.1): full download and
// search, and the end of a .gz file, which can only be read from its start.
//
//   bytes → lines (cut at RAW_LINE_CHARS) → colour codes off, redact, cut → filter
//
// The filter only ever sees redacted lines, so a search can't be used to probe
// a secret. Memory stays small whatever the file's size, and the event loop
// gets a turn at least every YIELD_MS.
import fs from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { pipeline } from "node:stream";
import { setImmediate as nextTurn } from "node:timers/promises";
import zlib from "node:zlib";
import { createLineRedactor, RAW_LINE_CHARS, type Redacted } from "./agent-logs/redact";
import { searchFilter } from "./log-filter";

const MIB = 1024 * 1024;
export type ReadLimits = { maxBytes: number; maxMs: number };
/** maxBytes counts after unpacking: a small .gz can hold an endless log. */
export const DOWNLOAD_LIMITS: ReadLimits = { maxBytes: 2048 * MIB, maxMs: 15 * 60_000 };
const SEARCH_LIMITS: ReadLimits = { maxBytes: 2048 * MIB, maxMs: 60_000 };
export const MAX_MATCHES = 1000;
/** Whole-file reads at once, for the whole hub. */
const MAX_FULL_READS = 2;
const YIELD_MS = 10;
const PIECE_BYTES = 64 * 1024;

export class LogReadError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
/** The read stopped at one of its limits: what was read so far is good. */
class LimitReached extends LogReadError {
  constructor(readonly limit: "size" | "time") {
    super(413, limit === "size" ? "This log is too large to read as a whole" : "Reading this log took too long");
  }
}

let fullReads = 0;
/** A slot for one whole-file read; 429 when all are taken. Call the result once when done. */
export function takeReadSlot(): () => void {
  if (fullReads >= MAX_FULL_READS) throw new LogReadError(429, "Two logs are already being read. Try again when one is done.");
  fullReads++;
  let held = true;
  return () => {
    if (held) fullReads--;
    held = false;
  };
}

/** Lines out of text that arrives in pieces; a longer line keeps RAW_LINE_CHARS + 1 characters. */
function createLineSplitter() {
  let partial = "";
  let open = false; // is there an unfinished line (an empty one counts once it has bytes)?
  const add = (piece: string) => {
    if (partial.length <= RAW_LINE_CHARS) partial += piece.slice(0, RAW_LINE_CHARS + 1 - partial.length);
  };
  return {
    push(text: string): string[] {
      const lines: string[] = [];
      let start = 0;
      for (let nl = text.indexOf("\n"); nl !== -1; nl = text.indexOf("\n", start)) {
        add(text.slice(start, nl));
        lines.push(partial);
        partial = "";
        start = nl + 1;
      }
      if (start < text.length) add(text.slice(start));
      open = partial !== "";
      return lines;
    },
    end(): string[] {
      const lines = open ? [partial] : [];
      partial = "";
      open = false;
      return lines;
    },
  };
}

/** Redacted lines out of raw bytes, cut anywhere: the pieces don't change the result. */
export async function* redactPieces(pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): AsyncGenerator<Redacted[]> {
  const decoder = new StringDecoder("utf8");
  const splitter = createLineSplitter();
  const redactor = createLineRedactor();
  for await (const piece of pieces) {
    const lines = redactor.push(splitter.push(decoder.write(piece)));
    if (lines.length) yield lines;
  }
  const last = [...redactor.push([...splitter.push(decoder.end()), ...splitter.end()]), ...redactor.end()];
  if (last.length) yield last;
}

const isDamage = (err: unknown): boolean => /^Z_/.test(String((err as { code?: unknown } | null)?.code));

/** One buffer for the whole file: a piece is only good until the next one is asked for. */
async function* plainBytes(fh: fs.promises.FileHandle, size: number, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  const buf = Buffer.allocUnsafe(PIECE_BYTES);
  for (let at = 0; at < size; ) {
    signal?.throwIfAborted();
    const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, size - at), at);
    if (bytesRead === 0) return; // shortened meanwhile
    at += bytesRead;
    yield buf.subarray(0, bytesRead);
  }
}

/** The file's bytes as they were when it was opened (a log that grows meanwhile still ends), unpacked. */
async function* fileBytes(file: string, limits: ReadLimits, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  const deadline = Date.now() + limits.maxMs;
  // The caller checked the path; a symlink or a pipe put there since is refused.
  const fh = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = await fh.stat();
    if (!stat.isFile()) throw new LogReadError(404, "Log file is no longer available");
    if (stat.size === 0) return;
    const bytes = file.endsWith(".gz")
      ? pipeline(fh.createReadStream({ end: stat.size - 1, autoClose: false, signal }), zlib.createGunzip(), () => {})
      : plainBytes(fh, stat.size, signal);
    let total = 0;
    let turn = Date.now();
    for await (const piece of bytes as AsyncIterable<Uint8Array>) {
      total += piece.length;
      if (total > limits.maxBytes) throw new LimitReached("size");
      yield piece;
      const now = Date.now();
      if (now > deadline) throw new LimitReached("time");
      if (now - turn >= YIELD_MS) {
        await nextTurn();
        turn = Date.now();
      }
    }
  } catch (err) {
    if (isDamage(err)) throw new LogReadError(422, "This .gz file is damaged or not completely written");
    throw err;
  } finally {
    await fh.close();
  }
}

/** The whole log as redacted text, in pieces. */
export async function* logText(file: string, { limits = DOWNLOAD_LIMITS, signal }: { limits?: ReadLimits; signal?: AbortSignal } = {}): AsyncGenerator<string> {
  for await (const lines of redactPieces(fileBytes(file, limits, signal))) yield `${lines.map((l) => l.text).join("\n")}\n`;
}

export type LogSearch = {
  matches: { line: number; text: string }[];
  /** There are more matches than these. */
  more: boolean;
  /** Lines looked at; the whole log unless more or stopped. */
  scanned: number;
  /** The limit that ended the search early. */
  stopped: "size" | "time" | null;
};

/** Search the whole log; line numbers start at 1. */
export async function searchLog(file: string, query: unknown, { limits = SEARCH_LIMITS, signal }: { limits?: ReadLimits; signal?: AbortSignal } = {}): Promise<LogSearch> {
  const filter = searchFilter(query);
  if (!filter) throw new LogReadError(400, "q must not be empty");
  const out: LogSearch = { matches: [], more: false, scanned: 0, stopped: null };
  try {
    for await (const lines of redactPieces(fileBytes(file, limits, signal))) {
      const hits = filter(lines.map((l) => l.text));
      for (const [i, hit] of hits.entries()) {
        if (!hit) continue;
        if (out.matches.length === MAX_MATCHES) return { ...out, more: true, scanned: out.scanned + i };
        out.matches.push({ line: out.scanned + i + 1, text: lines[i].text });
      }
      out.scanned += lines.length;
    }
  } catch (err) {
    if (!(err instanceof LimitReached)) throw err;
    out.stopped = err.limit;
  }
  return out;
}

/** The last `n` lines, at most `maxChars` characters, of a log that can only be read from its start (.gz). */
export async function lastLines(file: string, n: number, { maxChars = 5 * MIB, limits = SEARCH_LIMITS, signal }: { maxChars?: number; limits?: ReadLimits; signal?: AbortSignal } = {}): Promise<{ lines: Redacted[]; truncated: boolean }> {
  let kept: Redacted[] = [];
  let from = 0;
  let chars = 0;
  let truncated = false;
  for await (const lines of redactPieces(fileBytes(file, limits, signal))) {
    for (const line of lines) {
      kept.push(line);
      chars += line.text.length;
      while (kept.length - from > n || (chars > maxChars && kept.length - from > 1)) {
        chars -= kept[from++].text.length;
        truncated = true;
      }
      if (from > n) {
        kept = kept.slice(from);
        from = 0;
      }
    }
  }
  return { lines: kept.slice(from), truncated };
}
