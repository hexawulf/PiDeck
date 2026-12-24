// GET /api/hostlogs: the hub's own logs. List, end of one log, search and
// download of a whole one. Read-only; every line is redacted before it is
// filtered, counted or sent (services/log-reader.ts, agent-logs/redact.ts).
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type Response } from 'express';
import { linesFilter, LogFilterError } from '../services/log-filter';
import { SourceError, tailFile } from '../services/agent-logs/sources';
import { redactLines } from '../services/agent-logs/redact';
import { cachedLogs, getLogById, validateReadableFile, type LogItem } from '../services/host-logs';
import { followLog } from '../services/log-follow';
import { DOWNLOAD_LIMITS, lastLines, LogReadError, logText, searchLog, takeReadSlot } from '../services/log-reader';
import { hubSources, MAX_SOURCE_LINES } from '../services/hub-log-sources';
import { audit } from '../services/audit';
import { auditActor } from '../middleware/audit-actor';
import { sanitizeLogValue } from '../services/log-sanitize';

export { LOG_ID_RE } from '../services/host-logs';

const r = Router();
const MAX_TAIL_LINES = 5000;

type Params = { id: string };
type OpenLog = { log: LogItem; file: string };

/** The log an id stands for, checked again right before it is read. */
async function openLog(id: string): Promise<OpenLog> {
  const log = await getLogById(id);
  if (!log) throw new LogReadError(404, 'Log not found');
  const validated = await validateReadableFile(log.path);
  if (!validated) throw new LogReadError(404, 'Log file is no longer available');
  return { log, file: validated.path };
}

/** A journald unit or container of the hub itself; files come first, so they keep their ids. */
const isSource = async (id: string) => hubSources.has(id) && !(await cachedLogs()).some((l) => l.id === id);

const auditLog = (req: Request<Params>, action: 'read' | 'download' | 'search', log: Pick<LogItem, 'id'>): void =>
  audit({ area: 'local-log', action, fields: { id: sanitizeLogValue(log.id, 80) } }, auditActor(req));

/** Aborts when the browser goes away before the answer is complete. Ask for it first: it may already be gone. */
function closed(res: Response): AbortSignal {
  const ctrl = new AbortController();
  if (res.closed || res.destroyed || res.req.socket.destroyed) ctrl.abort();
  res.once('close', () => ctrl.abort());
  return ctrl.signal;
}

/** Runs a handler and answers its errors; after the first byte the only honest answer is a broken connection. */
const route = (handler: (req: Request<Params>, res: Response) => Promise<void>) => async (req: Request<Params>, res: Response) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) return void res.destroy();
    const known = error instanceof LogFilterError || error instanceof LogReadError || error instanceof SourceError;
    const swapped = (error as NodeJS.ErrnoException).code === 'ELOOP'; // a symlink since the check
    const status = known ? error.status : swapped ? 404 : 500;
    if (status === 429) res.setHeader('Retry-After', '10');
    if (status === 500) console.error('Error getting log content:', error);
    res.status(status).json({ message: known ? error.message : swapped ? 'Log file is no longer available' : 'Failed to get log content' });
  }
};

// GET /api/hostlogs - List all available logs
r.get('/', async (_req, res) => {
  try {
    const [files, sources] = await Promise.all([cachedLogs(), hubSources.list()]);
    res.json([...files, ...sources.filter((s) => !files.some((f) => f.id === s.id))]);
  } catch (error) {
    console.error('Error getting log list:', error);
    res.status(500).json({ message: 'Failed to get log list' });
  }
});

/** Name for the saved file, safe in a header. */
const fileName = (log: LogItem) => log.name.replace(/\.gz$/, '').replace(/[^a-zA-Z0-9._-]/g, '_');

// GET /api/hostlogs/:id/download - The whole log, .gz unpacked
r.get('/:id/download', route(async (req, res) => {
  const signal = closed(res);
  const { log, file } = await openLog(req.params.id);
  const release = takeReadSlot();
  const text = logText(file, { signal });
  try {
    auditLog(req, 'download', log);
    // Read the first piece before the headers go out: a damaged file still gets a proper answer.
    const first = req.method === 'HEAD' ? { done: true as const, value: undefined } : await text.next();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName(log)}"`);
    res.setHeader('X-Accel-Buffering', 'no'); // nginx passes a slow browser's pace on instead of filling its disk
    if (first.done) return void res.end();
    res.write(first.value);
    // The signal also ends a download whose browser stopped reading without closing.
    await pipeline(Readable.from(text, { objectMode: true, highWaterMark: 1 }), res, { signal: AbortSignal.timeout(DOWNLOAD_LIMITS.maxMs) });
  } finally {
    await text.return(undefined).catch(() => {});
    release();
  }
}));

// GET /api/hostlogs/:id/search?q= - Search the whole log
r.get('/:id/search', route(async (req, res) => {
  const signal = closed(res);
  const { log, file } = await openLog(req.params.id);
  linesFilter(req.query.q); // a bad pattern is refused before anything is read
  const release = takeReadSlot();
  try {
    auditLog(req, 'search', log);
    res.json(await searchLog(file, req.query.q, { signal }));
  } finally {
    release();
  }
}));

/** Lines to read from the end: 1..5000, 1000 when missing or not a number. */
const tailParam = (raw: unknown) => Math.min(Math.max(parseInt(String(raw || 1000), 10) || 1000, 1), MAX_TAIL_LINES);

async function follow(id: string, after: string | undefined, tail: number) {
  if (await isSource(id)) return hubSources.follow(id, after, tail);
  const { log, file } = await openLog(id);
  if (log.gz) throw new LogReadError(400, "A packed log doesn't change any more");
  return followLog(file, log.id, after, tail);
}

// GET /api/hostlogs/:id/follow?after=<cursor> - Only what is new since the last answer
r.get('/:id/follow', route(async (req, res) => {
  const { id } = req.params;
  const keep = linesFilter(req.query.grep);
  const after = typeof req.query.after === 'string' ? req.query.after : undefined;
  const { lines, pending, ...rest } = await follow(id, after, tailParam(req.query.tail));
  // One audit line per follow, not one every 3 seconds: a cursor only comes from an answer that has one.
  if (after === undefined || rest.restarted) auditLog(req, 'read', { id });
  const matches = keep?.(lines.map((l) => l.text)) ?? lines.map(() => true);
  const shown = (from: number, to: number) => lines.slice(from, to).filter((_, i) => matches[from + i]);
  const final = shown(0, lines.length - pending);
  const open = shown(lines.length - pending, lines.length);
  const count = (of: typeof lines) => of.reduce((n, l) => n + l.count, 0);
  res.json({ ...rest, lines: final.map((l) => l.text), pending: open.map((l) => l.text), redacted: count(final), pendingRedacted: count(open) });
}));

/** The redacted end of a log. A .gz file has to be read from its start. */
async function readTail({ log, file }: OpenLog, lines: number, signal: AbortSignal) {
  if (!log.gz) {
    const tail = await tailFile(file, lines);
    return { lines: redactLines(tail.lines), truncated: tail.truncated };
  }
  const release = takeReadSlot();
  try {
    return await lastLines(file, lines, { signal });
  } finally {
    release();
  }
}

async function sendSource(req: Request<Params>, res: Response): Promise<void> {
  const { id } = req.params;
  linesFilter(req.query.grep); // a bad pattern, also one given twice, is refused before anything is read
  const wanted = tailParam(req.query.tail);
  const tail = await hubSources.tail(id, wanted, req.query.grep as string | undefined);
  auditLog(req, 'read', { id });
  res.setHeader('X-PiDeck-Truncated', tail.truncated || wanted > MAX_SOURCE_LINES ? '1' : '0');
  res.setHeader('X-PiDeck-Redacted', String(tail.redacted));
  res.type('text/plain').send(tail.lines.join('\n'));
}

// GET /api/hostlogs/:id - Get log content
r.get('/:id', route(async (req, res) => {
  const signal = closed(res);
  if (await isSource(req.params.id)) return sendSource(req, res);
  const open = await openLog(req.params.id);
  // Validate the filter before reading anything: substring by default,
  // /regex/ only when short and free of nested quantifiers, with a time limit.
  const keep = linesFilter(req.query.grep);
  const tail = tailParam(req.query.tail);

  // The same reader and redaction as the agents (PD-16): whole lines from the
  // end of the file, secrets replaced before the filter sees them (a filter
  // must never match a secret's value), and say when older lines aren't shown.
  const { lines, truncated } = await readTail(open, tail, signal);
  const matches = keep?.(lines.map((l) => l.text));
  const shown = matches ? lines.filter((_, i) => matches[i]) : lines;
  res.setHeader('X-PiDeck-Truncated', truncated ? '1' : '0');
  res.setHeader('X-PiDeck-Redacted', String(shown.reduce((n, l) => n + l.count, 0)));
  const download = req.query.download === '1';
  if (download) res.setHeader('Content-Disposition', `attachment; filename="${open.log.name.replace(/[^a-zA-Z0-9._-]/g, '_')}.log"`);
  auditLog(req, download ? 'download' : 'read', open.log);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(shown.map((l) => l.text).join('\n'));
}));

export default r;
