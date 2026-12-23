// DNS-pinned SSRF egress guard for alert notifications.
//
// Security invariants:
// 1. Only http: / https: schemes; no embedded credentials (user:pass@host).
// 2. HTTPS required by default; http: permitted only when allowPrivate is set
//    and the resolved target is in an explicitly allowed private/loopback range.
// 3. DNS is resolved ONCE (all records). Every returned IP is validated before
//    any socket opens; if ANY record resolves to a blocked address, the request
//    is rejected.
// 4. The HTTP/HTTPS connection pins the already-validated IP via a custom
//    `lookup` function so DNS rebinding between validation and connect is
//    impossible, while preserving Host header and TLS SNI (`servername`).
// 5. Redirects (3xx) are NEVER followed.
// 6. One total deadline (default 5000 ms) covers DNS, connect, and the entire
//    response; the socket also has an inactivity timeout. Response bodies are
//    capped at 4096 bytes.
import dns from "dns";
import http from "http";
import https from "https";
import net from "net";

export type IpClass =
  | "public"
  | "private"
  | "loopback"
  | "link_local"
  | "unspecified"
  | "multicast"
  | "cgnat"
  | "reserved";

export type EgressPolicyOptions = {
  /** Allow RFC1918 / IPv6 ULA targets (PIDECK_NOTIFY_ALLOW_PRIVATE=1). */
  allowPrivate?: boolean;
  /** Allow loopback targets (strictly requires allowPrivate=true; for local E2E). */
  allowLoopback?: boolean;
  /** Override DNS lookup for unit tests. */
  lookupAll?: (hostname: string) => Promise<Array<{ address: string; family: 4 | 6 }>>;
  /** Request timeout in ms (default 5000). */
  timeoutMs?: number;
  /** Max response bytes read before destroying socket (default 4096). */
  maxResponseBytes?: number;
};

export type EgressResult =
  | { ok: true; status: number; bodyPreview: string }
  | { ok: false; status: number | null; error: string; retryable: boolean; blockedByPolicy?: boolean };

export function notifyEgressOptions(env: NodeJS.ProcessEnv = process.env): EgressPolicyOptions {
  const allowPrivate = env.PIDECK_NOTIFY_ALLOW_PRIVATE === "1" || env.PIDECK_NOTIFY_ALLOW_PRIVATE === "true";
  const allowLoopback = allowPrivate && (env.PIDECK_NOTIFY_ALLOW_LOOPBACK === "1" || env.PIDECK_NOTIFY_ALLOW_LOOPBACK === "true");
  return { allowPrivate, allowLoopback };
}

function classifyIpv4Parts(a: number, b: number, c: number, d: number): IpClass {
  if (a === 0) return "unspecified"; // 0.0.0.0/8
  if (a === 127) return "loopback"; // 127.0.0.0/8
  if (a === 169 && b === 254) return "link_local"; // 169.254.0.0/16 (incl. cloud metadata 169.254.169.254)
  if (a === 10) return "private"; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return "private"; // 172.16.0.0/12
  if (a === 192 && b === 168) return "private"; // RFC1918 class-C private /16
  if (a === 100 && b >= 64 && b <= 127) return "cgnat"; // 100.64.0.0/10
  if (a >= 224 && a <= 239) return "multicast"; // 224.0.0.0/4
  if (a >= 240) return "reserved"; // 240.0.0.0/4 & 255.255.255.255
  if (a === 192 && b === 0 && c === 0) return "reserved"; // 192.0.0.0/24 IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return "reserved"; // 198.18.0.0/15 benchmarking
  // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 are TEST-NETs; treat as public-routable-format unless needed, or reserved?
  // Keep standard non-routable check on actual internal/metadata ranges.
  void d;
  return "public";
}

function expandIpv6(ip: string): number[] | null {
  const clean = ip.replace(/%.*$/, "").toLowerCase();
  // Handle embedded IPv4 tail like ::ffff:127.0.0.1 or ::127.0.0.1
  let normalized = clean;
  const lastColon = clean.lastIndexOf(":");
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes(".")) {
    const v4 = clean.slice(lastColon + 1).split(".").map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

export function classifyIp(ip: string): IpClass {
  const trimmed = ip.trim().replace(/^\[|\]$/g, "");
  if (net.isIPv4(trimmed)) {
    const parts = trimmed.split(".").map(Number);
    return classifyIpv4Parts(parts[0], parts[1], parts[2], parts[3]);
  }
  if (net.isIPv6(trimmed)) {
    const g = expandIpv6(trimmed);
    if (!g) return "reserved";
    // :: (unspecified)
    if (g.every((n) => n === 0)) return "unspecified";
    // ::1 (loopback)
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return "loopback";
    // IPv4-mapped ::ffff:a.b.c.d or IPv4-compatible ::a.b.c.d
    const isV4Mapped = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff;
    const isV4Compat = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && (g[6] !== 0 || g[7] > 1);
    // IPv4-translated ::ffff:0:a.b.c.d (SIIT)
    const isV4Translated = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0;
    // NAT64 well-known prefix 64:ff9b::/96
    const isNat64 = g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
    if (isV4Mapped || isV4Compat || isV4Translated || isNat64) {
      return classifyIpv4Parts((g[6] >> 8) & 0xff, g[6] & 0xff, (g[7] >> 8) & 0xff, g[7] & 0xff);
    }
    // 6to4 2002::/16 embeds IPv4 in g[1], g[2]
    if (g[0] === 0x2002) {
      return classifyIpv4Parts((g[1] >> 8) & 0xff, g[1] & 0xff, (g[2] >> 8) & 0xff, g[2] & 0xff);
    }
    // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfe80) return "link_local";
    // fc00::/7 unique local (ULA)
    if ((g[0] & 0xfe00) === 0xfc00) return "private";
    // ff00::/8 multicast
    if ((g[0] & 0xff00) === 0xff00) return "multicast";
    // Teredo 2001::/32 hides an IPv4 address; 2001:db8::/32 and 3fff::/20 are documentation.
    if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return "reserved";
    if (g[0] === 0x3fff && g[1] < 0x1000) return "reserved";
    // Only 2000::/3 is global unicast; the rest (64:ff9b:1::/48, 100::/64, fec0::/10, …) is not public.
    return (g[0] & 0xe000) === 0x2000 ? "public" : "reserved";
  }
  return "reserved";
}

export function isIpAllowed(ip: string, opts: EgressPolicyOptions = {}): { allowed: boolean; reason?: string; ipClass: IpClass } {
  const ipClass = classifyIp(ip);
  if (ipClass === "public") return { allowed: true, ipClass };
  if (ipClass === "private" && opts.allowPrivate) return { allowed: true, ipClass };
  if (ipClass === "loopback" && opts.allowPrivate && opts.allowLoopback) return { allowed: true, ipClass };
  if (ipClass === "private") {
    return { allowed: false, ipClass, reason: "Private network target blocked (set PIDECK_NOTIFY_ALLOW_PRIVATE=1 to opt in)" };
  }
  return { allowed: false, ipClass, reason: `Target address class '${ipClass}' is blocked by egress policy` };
}

export function validateNotificationUrlSyntax(rawUrl: string, opts: EgressPolicyOptions = {}): { ok: true; url: URL } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Invalid URL" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "Only http:// and https:// URLs are supported" };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Embedded credentials in URL are not allowed" };
  }
  if (!url.hostname) {
    return { ok: false, error: "URL hostname is required" };
  }
  if (url.protocol === "http:" && !opts.allowPrivate) {
    return { ok: false, error: "HTTPS is required unless PIDECK_NOTIFY_ALLOW_PRIVATE=1 is enabled for a private target" };
  }
  const bareHost = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(bareHost)) {
    const verdict = isIpAllowed(bareHost, opts);
    if (!verdict.allowed) return { ok: false, error: verdict.reason ?? "Target IP blocked" };
    if (url.protocol === "http:" && verdict.ipClass === "public") {
      return { ok: false, error: "Plain HTTP is not allowed for public targets; use HTTPS" };
    }
  }
  return { ok: true, url };
}

async function defaultLookupAll(hostname: string): Promise<Array<{ address: string; family: 4 | 6 }>> {
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
}

export async function resolveAndValidateEgress(
  rawUrl: string,
  opts: EgressPolicyOptions = {},
): Promise<{ ok: true; url: URL; pinnedIp: string; family: 4 | 6 } | { ok: false; error: string }> {
  const syntax = validateNotificationUrlSyntax(rawUrl, opts);
  if (!syntax.ok) return syntax;
  const { url } = syntax;
  const bareHost = url.hostname.replace(/^\[|\]$/g, "");

  let records: Array<{ address: string; family: 4 | 6 }>;
  const ipFamily = net.isIP(bareHost);
  if (ipFamily === 4 || ipFamily === 6) {
    records = [{ address: bareHost, family: ipFamily }];
  } else {
    try {
      records = await (opts.lookupAll ?? defaultLookupAll)(bareHost);
    } catch {
      return { ok: false, error: "DNS resolution failed" };
    }
    if (records.length === 0) return { ok: false, error: "DNS resolution returned no addresses" };
  }

  for (const rec of records) {
    const verdict = isIpAllowed(rec.address, opts);
    if (!verdict.allowed) {
      return { ok: false, error: verdict.reason ?? "Resolved target IP blocked by egress policy" };
    }
    if (url.protocol === "http:" && verdict.ipClass === "public") {
      return { ok: false, error: "Plain HTTP is not allowed for public targets; use HTTPS" };
    }
  }

  return { ok: true, url, pinnedIp: records[0].address, family: records[0].family };
}

export async function sendPinnedNotificationRequest(
  rawUrl: string,
  input: { method?: "POST"; headers: Record<string, string>; body: string },
  opts: EgressPolicyOptions = {},
): Promise<EgressResult> {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxBytes = opts.maxResponseBytes ?? 4096;
  const deadlineAt = Date.now() + timeoutMs;

  return new Promise<EgressResult>((resolve) => {
    let settled = false;
    let req: http.ClientRequest | undefined;
    const finish = (result: EgressResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(totalDeadline);
      resolve(result);
    };
    const totalDeadline = setTimeout(() => {
      finish({ ok: false, status: null, error: `Request exceeded total deadline (${timeoutMs} ms)`, retryable: true });
      req?.destroy();
    }, timeoutMs);

    const start = async () => {
      // The total deadline starts before DNS. A late DNS answer must not open a socket.
      const resolved = await resolveAndValidateEgress(rawUrl, opts);
      if (settled) return;
      if (!resolved.ok) {
        finish({ ok: false, status: null, error: resolved.error, retryable: false, blockedByPolicy: true });
        return;
      }

      const { url, pinnedIp, family } = resolved;
      const transport = url.protocol === "https:" ? https : http;
      const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
      const payload = Buffer.from(input.body, "utf8");

      // Pin the validated IP directly via lookup so no second DNS resolution occurs.
      // Node calls custom lookup with `{ all: true }` when autoSelectFamily is enabled.
      const pinnedLookup: http.RequestOptions["lookup"] = ((
        _hostname: string,
        options: { all?: boolean } | ((err: NodeJS.ErrnoException | null, address: string, family: number) => void),
        cb?: (err: NodeJS.ErrnoException | null, address: unknown, family?: number) => void,
      ) => {
        if (typeof options === "function") {
          options(null, pinnedIp, family);
          return;
        }
        if (!cb) return;
        if (options && options.all) {
          cb(null, [{ address: pinnedIp, family }]);
        } else {
          cb(null, pinnedIp, family);
        }
      }) as http.RequestOptions["lookup"];

      req = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: input.method ?? "POST",
          headers: {
            ...input.headers,
            "Content-Length": String(payload.length),
          },
          lookup: pinnedLookup,
          // Keep the existing inactivity timeout, capped by the total deadline.
          timeout: Math.max(1, deadlineAt - Date.now()),
          ...(url.protocol === "https:" ? { servername: net.isIP(url.hostname) ? undefined : url.hostname } : {}),
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const chunks: Buffer[] = [];
          let bytes = 0;

          res.on("data", (chunk: Buffer) => {
            if (bytes < maxBytes) {
              const slice = chunk.subarray(0, maxBytes - bytes);
              chunks.push(slice);
              bytes += slice.length;
            }
            if (bytes >= maxBytes) {
              res.destroy();
            }
          });

          const onDone = () => {
            const preview = Buffer.concat(chunks).toString("utf8").slice(0, 256);
            if (status >= 200 && status < 300) {
              finish({ ok: true, status, bodyPreview: preview });
              return;
            }
            if (status >= 300 && status < 400) {
              finish({ ok: false, status, error: `Redirect (${status}) blocked by egress policy`, retryable: false, blockedByPolicy: true });
              return;
            }
            const retryable = status === 429 || status >= 500;
            finish({ ok: false, status, error: `Upstream returned HTTP ${status}`, retryable });
          };

          res.once("end", onDone);
          res.once("close", onDone);
        },
      );

      req.on("timeout", () => {
        req?.destroy(new Error("Request timed out"));
      });

      req.on("error", (err) => {
        const msg = err instanceof Error ? err.message : "Network error";
        finish({ ok: false, status: null, error: msg.slice(0, 200), retryable: true });
      });

      req.end(payload);
    };

    void start().catch(() => {
      finish({ ok: false, status: null, error: "Network error", retryable: true });
    });
  });
}
