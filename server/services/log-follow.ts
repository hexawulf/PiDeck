// Following a hub log (4.1): the first answer holds its last lines, each next
// one only what was written since.
//
// The cursor says which file, how far it was read and where redaction stopped.
// It goes through the browser, so it is signed: a chosen position could start
// reading in the middle of a secret, where no rule recognises it.
//
// A private key can arrive in parts. Lines that a later line can still turn
// into key material are sent as `pending`: hidden if in doubt, read again next
// time and then replaced.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import { constants } from "node:fs";
import { createLineRedactor, MAX_PEM_LINES, type Redacted, type RedactorState } from "./agent-logs/redact";
import { LogReadError } from "./log-reader";

/** More than this between two answers is not caught up with: the reader gets the end of the log instead. */
const MAX_READ_BYTES = 2 * 1024 * 1024;
const PRINT_BYTES = 64;
/** New with every start of the hub; an old cursor then just starts again. */
const KEY = randomBytes(32);

/** Why the reader gets the end of the log again instead of what is new. */
type Restart = "rotated" | "shortened" | "behind" | "expired";
type Cursor = {
  file: string; // device and inode
  pos: number; // start of the first line that isn't final
  end: number; // end of the last whole line read
  seen: number; // redactor state, see RedactorState
  body: boolean;
  /** `end` is inside a line whose start was not read: what comes up to the next line break is its rest, and isn't sent. */
  mid: boolean;
  print: string; // of the bytes before `end`: a file emptied and written again looks different
};
export type FollowResult = {
  lines: Redacted[];
  /** How many of `lines`, at the end, the next answer replaces. */
  pending: number;
  /** Nothing new: keep the lines on screen, the pending ones too. */
  unchanged: boolean;
  restarted: Restart | null;
  /** The log has older lines than these (only when it starts or starts again). */
  truncated: boolean;
  cursor: string;
};

/** Keyed, so that a cursor can neither be made up nor used to guess what the lines behind it hold. */
export const mac = (data: string | Buffer) => createHmac("sha256", KEY).update(data).digest("base64url");

function encode(logId: string, c: Cursor): string {
  const body = [c.file, c.pos, c.end, c.seen, c.body ? 1 : 0, c.mid ? 1 : 0, c.print].join(".");
  return `${body}.${mac(`${logId}\n${body}`)}`;
}

function decode(logId: string, raw: string): Cursor | null {
  const cut = raw.lastIndexOf(".");
  const body = raw.slice(0, cut);
  const given = Buffer.from(raw.slice(cut + 1));
  const want = Buffer.from(mac(`${logId}\n${body}`));
  if (cut < 0 || given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const [file, pos, end, seen, isBody, mid, print] = body.split(".");
  return { file, pos: Number(pos), end: Number(end), seen: Number(seen), body: isBody === "1", mid: mid === "1", print };
}

async function read(fh: fs.FileHandle, from: number, to: number): Promise<Buffer> {
  const buf = Buffer.alloc(Math.max(to - from, 0));
  let got = 0;
  while (got < buf.length) {
    const { bytesRead } = await fh.read(buf, got, buf.length - got, from + got);
    if (bytesRead === 0) break; // shortened meanwhile
    got += bytesRead;
  }
  return buf.subarray(0, got);
}

const print = async (fh: fs.FileHandle, end: number) => mac(await read(fh, Math.max(end - PRINT_BYTES, 0), end)).slice(0, 16);

type Line = { start: number; text: string };
/** The whole lines in `buf`, which starts at byte `at` of the file, and the unfinished one after them. */
function split(buf: Buffer, at: number): { lines: Line[]; end: number; rest: string } {
  const lines: Line[] = [];
  let start = 0;
  for (let nl = buf.indexOf(10); nl !== -1; nl = buf.indexOf(10, start)) {
    lines.push({ start: at + start, text: buf.toString("utf8", start, nl) });
    start = nl + 1;
  }
  return { lines, end: at + start, rest: buf.toString("utf8", start) };
}

/** Redact `lines`; `rest` is an unfinished last line to show (as pending); at most the last `show` lines go out. */
async function answer(fh: fs.FileHandle, logId: string, file: string, part: { lines: Line[]; end: number; rest?: string; mid?: boolean }, { from, show = Infinity }: { from?: RedactorState; show?: number } = {}) {
  const redactor = createLineRedactor(from);
  const final = redactor.push(part.lines.map((l) => l.text));
  const { state } = redactor.open();
  const last = [...(part.rest ? redactor.push([part.rest]) : []), ...redactor.end({ hideOpen: true })];
  const cursor: Cursor = {
    file, pos: part.lines[final.length]?.start ?? part.end, end: part.end,
    seen: state.seen, body: state.lastIsBody, mid: part.mid ?? false, print: await print(fh, part.end),
  };
  const lines = [...final, ...last].slice(-show);
  return { lines, pending: Math.min(last.length, lines.length), cursor: encode(logId, cursor) };
}

/** The last `n` lines, reading only the end of the file. */
async function startAtEnd(fh: fs.FileHandle, logId: string, file: string, size: number, n: number, restarted: Restart | null): Promise<FollowResult> {
  const from = size - Math.min(size, Math.max(MAX_READ_BYTES, n * 1024));
  const buf = await read(fh, from, size);
  // One line longer than all of that: its start, with the name of a secret perhaps, is out of reach.
  if (from > 0 && !buf.includes(10)) return { ...(await answer(fh, logId, file, { lines: [], end: size, mid: true })), unchanged: false, restarted, truncated: true };
  const skip = from > 0 ? buf.indexOf(10) + 1 : 0; // the first line is not whole
  const part = split(buf.subarray(skip), from + skip);
  // Redact from further back than is shown: the BEGIN of a key may stand there.
  const lines = part.lines.slice(-(n + MAX_PEM_LINES));
  const truncated = from > 0 || part.lines.length + (part.rest ? 1 : 0) > n;
  return { ...(await answer(fh, logId, file, { ...part, lines }, { show: n })), unchanged: false, restarted, truncated };
}

/** What `after` still has to get of this log, or its last `n` lines without one. */
export async function followLog(path: string, logId: string, after: string | undefined, n: number): Promise<FollowResult> {
  const fh = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fh.stat();
    if (!stat.isFile()) throw new LogReadError(404, "Log file is no longer available");
    const { size } = stat;
    const file = `${stat.dev}-${stat.ino}`;
    const again = (why: Restart | null) => startAtEnd(fh, logId, file, size, n, why);

    if (after === undefined) return await again(null);
    const c = decode(logId, after);
    if (!c) return await again("expired");
    if (c.file !== file) return await again("rotated");
    if (size < c.end || (await print(fh, c.end)) !== c.print) return await again("shortened");
    if (size - c.pos > MAX_READ_BYTES) return await again("behind");
    const quiet: FollowResult = { lines: [], pending: 0, unchanged: true, restarted: null, truncated: false, cursor: after };
    if (size === c.end) return quiet;
    const part = split(await read(fh, c.pos, size), c.pos);
    // Only whole lines: half a line can hold half a secret, which no rule recognises.
    if (part.end <= c.end) return quiet;
    if (c.mid) part.lines.shift();
    return { ...(await answer(fh, logId, file, { lines: part.lines, end: part.end }, { from: { seen: c.seen, lastIsBody: c.body } })), unchanged: false, restarted: null, truncated: false };
  } finally {
    await fh.close();
  }
}
