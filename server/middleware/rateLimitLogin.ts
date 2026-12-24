import net from 'net';
import { isCloudflareEdge } from './cloudflare';
import type { Request, Response, NextFunction } from 'express';
import { trustCloudflare } from '../config';
import { audit } from '../services/audit';
import { sanitizeLogValue } from '../services/log-sanitize';

const WINDOW_MS = 10 * 60 * 1000; // 10 min
const MAX_ATTEMPTS = 10;
const MAX_RATE_LIMIT_ENTRIES = 10_000;

/**
 * The address the limit is counted against. CF-Connecting-IP only counts
 * with PIDECK_CLOUDFLARE=1 (see server/config.ts) and only when it parses as
 * a valid IP address; otherwise it's ignored and req.ip is used (which
 * honours TRUST_PROXY for X-Forwarded-For). The header also needs the right
 * sender: a client that reaches the origin directly could put anything in it.
 */
export function clientKey(
  req: Pick<Request, 'headers' | 'ip'>,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (trustCloudflare(env) && isCloudflareEdge(req.ip)) {
    const cf = req.headers['cf-connecting-ip'];
    const value = Array.isArray(cf) ? cf[0] : cf;
    const trimmed = value?.trim();
    if (trimmed && net.isIP(trimmed) !== 0) return trimmed;
  }
  return req.ip || 'unknown';
}

/**
 * What the limits count: the address, or for IPv6 its /64 network, because one
 * customer usually has at least a whole /64 to pick addresses from. Logs keep
 * the full address (clientKey).
 */
export function limitKey(address: string): string {
  if (net.isIPv4(address) || !net.isIPv6(address)) return address;
  const plain = address.split('%')[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(plain);
  if (mapped) return mapped[1];
  const [head, tail] = plain.split('::');
  const left = head ? head.split(':') : [];
  if (tail !== undefined) {
    const right = tail ? tail.split(':') : [];
    const width = (groups: string[]) => groups.reduce((n, g) => n + (g.includes('.') ? 2 : 1), 0);
    left.push(...Array<string>(Math.max(0, 8 - width(left) - width(right))).fill('0'), ...right);
  }
  return `${left.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

export function createRateLimitLogin(opts?: {
  maxEntries?: number;
  windowMs?: number;
  maxAttempts?: number;
  now?: () => number;
  warn?: (msg: string, ip: string, req: Request) => void;
}) {
  const bucket = new Map<string, { count: number; reset: number }>();
  const maxEntries = opts?.maxEntries ?? MAX_RATE_LIMIT_ENTRIES;
  const windowMs = opts?.windowMs ?? WINDOW_MS;
  const maxAttempts = opts?.maxAttempts ?? MAX_ATTEMPTS;
  const nowFn = opts?.now ?? Date.now;
  // default: the log and the audit page; the limit also covers password changes, by someone signed in
  const warn = opts?.warn ?? ((line: string, ip: string, req: Request) => {
    const s = req.session as { userId?: number; email?: string } | undefined;
    const signedIn = s?.userId !== undefined && (req.originalUrl || '').split('?')[0].endsWith('/change-password');
    audit({ area: 'auth', action: signedIn ? 'password-change' : 'sign-in', result: 'rate-limited', line, level: 'warn', anonymous: !signedIn }, signedIn ? { user: s.userId, email: s.email, ip } : { ip });
  });

  setInterval(() => {
    const now = nowFn();
    for (const [ip, entry] of bucket) {
      if (now > entry.reset) bucket.delete(ip);
    }
  }, 60 * 1000).unref();

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const ip = clientKey(req);
    const key = limitKey(ip);
    const now = nowFn();
    const existing = bucket.get(key);
    const entry = existing ?? { count: 0, reset: now + windowMs };
    if (now > entry.reset) {
      entry.count = 0;
      entry.reset = now + windowMs;
    }
    entry.count += 1;
    if (existing) {
      bucket.delete(key);
    } else if (bucket.size >= maxEntries) {
      const oldest = bucket.keys().next().value;
      if (oldest !== undefined) bucket.delete(oldest);
    }
    bucket.set(key, entry);
    if (entry.count > maxAttempts) {
      warn(
        `[audit] rate-limit result=429 ip=${sanitizeLogValue(ip, 64)} path=${sanitizeLogValue((req.originalUrl || req.path || '').split('?')[0], 120)}`,
        ip,
        req,
      );
      res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000).toString());
      return res.status(429).json({ message: 'Too many login attempts. Try again later.' });
    }
    return next();
  };

  middleware.size = () => bucket.size;
  return middleware;
}

export const rateLimitLogin = createRateLimitLogin();
