// The hub's own log files for the Logs tab: the fixed list (server/config.ts),
// nginx's and ~/logs. A request names an id from this list, never a path.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PIDECK_LOGS_DIR, hostLogs } from '../config';

const LARGE_LOG_BYTES = 50 * 1024 * 1024;
const MAX_LOG_ID_LENGTH = 128; // LOG_ID_RE
// The list scans ~/logs (160+ files on hub), nginx and the configured
// logs; reads and list refreshes within this window share one scan (PD-16).
const LIST_CACHE_MS = 5_000;
const NGINX_LOG_DIR = '/var/log/nginx';

export interface LogItem {
  id: string;
  name: string;
  label: string;
  path: string;
  size: number;
  mtime: string;
  source: 'home' | 'nginx' | 'pm2' | 'project';
  large?: boolean;
  /** A .gz file: read from its start, never followed. */
  gz?: boolean;
}

interface ValidatedLogFile {
  path: string;
  stat: fs.Stats;
}

/** "App Out", and "App Out (2)" for app-out.log.2.gz: the older ones of a log are told apart by their number or date. */
function labelFromFilename(filename: string): string {
  const age = /\.log\.(\d+)(?:\.gz)?$/.exec(filename)?.[1];
  const name = filename
    .replace(/\.log(\.\d+)?(\.gz)?$/, '')
    .replace(/\.gz$/, '')
    .replace(/\.\d{4}-\d{2}-\d{2}(\.0)?$/, '')
    .replace(/[-_.]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim();
  return age ? `${name} (${age})` : name;
}

/** app.log, app.log.1, and what logrotate and pm2-logrotate pack: app.log.2.gz, app.log.20261206.gz, app__2026-12-06.log.gz */
function isLogFile(filename: string): boolean {
  return /\.log(?:\.\d+)?(?:\.gz)?$/.test(filename);
}

function isWithinDir(filePath: string, baseDir: string): boolean {
  const relative = path.relative(baseDir, filePath);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// Fixed log files: generic defaults + PIDECK_HOST_LOGS (see server/config.ts).
// Missing or unreadable files are simply not listed.
const HOST_LOGS = hostLogs();

function sizeAndKind({ path: file, stat }: ValidatedLogFile): Pick<LogItem, 'size' | 'large' | 'gz'> {
  return { size: stat.size, large: stat.size > LARGE_LOG_BYTES, ...(file.endsWith('.gz') ? { gz: true } : {}) };
}

export async function validateReadableFile(filePath: string, allowedBaseDir?: string): Promise<ValidatedLogFile | null> {
  try {
    const lstat = await fs.promises.lstat(filePath);
    if (!lstat.isFile() || lstat.isSymbolicLink()) {
      return null;
    }

    const resolvedPath = await fs.promises.realpath(filePath);
    if (resolvedPath !== filePath) {
      return null;
    }

    if (allowedBaseDir && !isWithinDir(resolvedPath, allowedBaseDir)) {
      return null;
    }

    await fs.promises.access(resolvedPath, fs.constants.R_OK);
    const stat = await fs.promises.stat(resolvedPath);
    if (!stat.isFile()) {
      return null;
    }

    return { path: resolvedPath, stat };
  } catch {
    return null;
  }
}

// Get rotated log files for nginx
async function getNginxRotatedLogs(): Promise<LogItem[]> {
  const logs: LogItem[] = [];
  
  try {
    const files = await fs.promises.readdir(NGINX_LOG_DIR);
    const nginxPatterns = [
      /^access\.log(?:\.\d+(?:\.gz)?)?$/,
      /^error\.log(?:\.\d+(?:\.gz)?)?$/
    ];
    
    for (const file of files) {
      if (nginxPatterns.some(pattern => pattern.test(file))) {
        const filePath = path.join(NGINX_LOG_DIR, file);
        const validated = await validateReadableFile(filePath, NGINX_LOG_DIR);
        if (validated) {
          const id = `nginx_${file.replace(/[^a-zA-Z0-9]/g, '_')}`;
          logs.push({
            id,
            name: file,
            label: `Nginx ${labelFromFilename(file)}`,
            path: validated.path,
            mtime: validated.stat.mtime.toISOString(),
            source: 'nginx',
            ...sizeAndKind(validated)
          });
        }
      }
    }
  } catch {
    // Skip if directory doesn't exist or can't be read
  }
  
  return logs;
}

async function scanHomeLogs(): Promise<LogItem[]> {
  const logs: LogItem[] = [];
  const logDir = PIDECK_LOGS_DIR;
  
  try {
    const files = await fs.promises.readdir(logDir);
    
    for (const file of files) {
      if (file.startsWith('.')) continue;
      if (file.endsWith('.lock') || file.endsWith('.bak')) continue;
      if (!isLogFile(file)) continue;
      
      const filePath = path.join(logDir, file);
      const validated = await validateReadableFile(filePath, logDir);

      if (validated) {
        logs.push({
          id: `home_${file.replace(/[^a-zA-Z0-9]/g, '_')}`,
          name: file,
          label: labelFromFilename(file),
          path: validated.path,
          mtime: validated.stat.mtime.toISOString(),
          source: 'home',
          ...sizeAndKind(validated)
        });
      }
    }
  } catch {
    // Skip if directory doesn't exist or can't be read
  }
  
  return logs;
}

/**
 * An id comes from the file name with everything but [a-zA-Z0-9] as "_", so
 * "app-1.log" and "app_1.log" want the same one, and a long name gives an id
 * the API refuses. Configured logs, then the first by path, keep the plain id
 * (pins and links use it); the others get a hash of their path at the end.
 */
function withUniqueIds(logs: LogItem[]): LogItem[] {
  const taken = new Set(HOST_LOGS.map(log => log.id));
  const configured = new Set(HOST_LOGS.map(log => log.path));
  const byPath = [...logs].sort((a, b) => (a.path < b.path ? -1 : 1));
  const ids = new Map<string, string>();
  for (const log of byPath) {
    if (configured.has(log.path)) {
      ids.set(log.path, log.id);
      continue;
    }
    const hash = createHash('sha256').update(log.path).digest('hex').slice(0, 8);
    const id = taken.has(log.id) || log.id.length > MAX_LOG_ID_LENGTH
      ? `${log.id.slice(0, MAX_LOG_ID_LENGTH - hash.length - 1)}_${hash}`
      : log.id;
    taken.add(id);
    ids.set(log.path, id);
  }
  return logs.map(log => ({ ...log, id: ids.get(log.path) ?? log.id }));
}

// Get all log files
async function getAllLogs(): Promise<LogItem[]> {
  const logs: LogItem[] = [];
  
  // Add configured logs (these take priority in de-duplication)
  for (const log of HOST_LOGS) {
    const validated = await validateReadableFile(log.path);
    if (validated) {
      logs.push({
        id: log.id,
        name: log.name,
        label: log.label,
        path: validated.path,
        mtime: validated.stat.mtime.toISOString(),
        source: log.source,
        ...sizeAndKind(validated)
      });
    }
  }

  // Add nginx rotated logs
  const nginxLogs = await getNginxRotatedLogs();
  logs.push(...nginxLogs);
  
  // Add home logs
  const homeLogs = await scanHomeLogs();
  logs.push(...homeLogs);
  
  // De-duplicate by path (first entry wins → allowlist takes priority)
  const seen = new Map<string, LogItem>();
  for (const log of logs) {
    if (!seen.has(log.path)) seen.set(log.path, log);
  }
  const uniqueLogs = withUniqueIds(Array.from(seen.values()));
  return uniqueLogs.sort((a, b) => new Date(b.mtime).getTime() - new Date(a.mtime).getTime());
}

let listCache: { at: number; logs: Promise<LogItem[]> } | null = null;
let lastForcedRefresh = 0;
export const LOG_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

/** getAllLogs(), shared for LIST_CACHE_MS (an in-flight scan is shared too). */
export function cachedLogs(fresh = false): Promise<LogItem[]> {
  const now = Date.now();
  if (fresh || !listCache || now - listCache.at > LIST_CACHE_MS) {
    const logs = getAllLogs();
    const entry = { at: now, logs };
    listCache = entry;
    logs.catch(() => { if (listCache === entry) listCache = null; });
  }
  return listCache!.logs;
}

// Get log file by ID. Reject malformed IDs early and throttle forced cache
// refreshes so unknown-ID sprays cannot bypass the 5s scan cache (API-005).
export async function getLogById(id: string): Promise<LogItem | null> {
  if (!LOG_ID_RE.test(id)) return null;
  const hit = (await cachedLogs()).find(log => log.id === id);
  if (hit) return hit;
  const now = Date.now();
  if (now - lastForcedRefresh < LIST_CACHE_MS) return null;
  lastForcedRefresh = now;
  return (await cachedLogs(true)).find(log => log.id === id) || null;
}
