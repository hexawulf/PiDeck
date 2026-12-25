// Pure synthetic log generator with deterministic secret redaction.
// Includes fake secrets (password=hunter2, Bearer abc.def.ghi) that are
// ALWAYS redacted before being returned, matching PiDeck's agent/hub redaction.
import { createPrng, hashSeed } from "./prng";
import type { DemoAgentLogSource, DemoAgentLogTail, DemoHostId, DemoHostLogEntry, DemoLogSearch } from "./types";

const REDACTED = "[REDACTED]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\b(password|passwd|secret|token|api[_-]?key)\s*=\s*([^\s,;]+)/gi,
];

/** Pure redactor matching server/services/agent-logs/redact.ts behavior for demo lines. */
function redactDemoLine(raw: string): { line: string; count: number } {
  let count = 0;
  let line = raw;
  line = line.replace(SECRET_PATTERNS[0], (_m, scheme: string) => {
    count++;
    return `${scheme} ${REDACTED}`;
  });
  line = line.replace(SECRET_PATTERNS[1], (_m, key: string) => {
    count++;
    return `${key}=${REDACTED}`;
  });
  return { line, count };
}

function isoSec(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function generateRawLines(hostId: DemoHostId, sourceId: string, nowMs: number, seed: number, count: number): string[] {
  const minuteBase = Math.floor(nowMs / 60_000) * 60_000;
  const rng = createPrng(hashSeed(seed, `logs:${hostId}:${sourceId}:${Math.floor(minuteBase / 300_000)}`));
  const templates: Record<string, string[]> = {
    nginx_access: [
      "192.0.2.41 - - [TS] \"GET /api/overview HTTP/2.0\" 200 4218 \"-\" \"Mozilla/5.0\"",
      "192.0.2.42 - - [TS] \"GET /api/system/info HTTP/2.0\" 200 1842 \"-\" \"Mozilla/5.0\"",
      "192.0.2.55 - - [TS] \"POST /api/auth/login HTTP/2.0\" 200 92 Authorization: Bearer abc.def.ghi",
      "192.0.2.41 - - [TS] \"GET /assets/index.js HTTP/2.0\" 304 0 \"-\" \"Mozilla/5.0\"",
      "192.0.2.88 - - [TS] \"GET /healthz HTTP/2.0\" 204 0 \"-\" \"UptimeMonitor/2.0\"",
    ],
    journal_pideck: [
      "[TS] HOST pideck[812]: INFO hub listening on 127.0.0.1:5006",
      "[TS] HOST pideck[812]: INFO sampler tick: 4 hosts in 148ms",
      "[TS] HOST pideck[812]: WARN notification channel ntfy answered 503, trying again; token=demo_tok_1207",
      "[TS] HOST systemd[1]: pideck.service: Consumed 2min 11.204s CPU time.",
    ],
    nginx_access_log_2_gz: [
      "192.0.2.41 - - [TS] \"GET /api/history HTTP/2.0\" 200 9120 \"-\" \"Mozilla/5.0\"",
      "192.0.2.60 - - [TS] \"GET /favicon.ico HTTP/2.0\" 404 0 \"-\" \"Mozilla/5.0\"",
      "192.0.2.55 - - [TS] \"GET /api/overview HTTP/2.0\" 502 157 Authorization: Bearer abc.def.ghi",
    ],
    nginx_error: [
      "[TS] [warn] 1042#1042: *918 upstream response buffered to temporary file",
      "[TS] [info] 1042#1042: *919 client closed keepalive connection",
      "[TS] [error] 1042#1042: *924 upstream timed out (110: Connection timed out) while proxying vps-edge",
    ],
    pm2_pideck_out: [
      "[TS] INFO [sampler] tick complete: 4 hosts (3 online, 1 offline) in 148ms",
      "[TS] INFO [http] GET /api/overview 200 11ms",
      "[TS] INFO [auth] session refreshed Bearer abc.def.ghi",
      "[TS] WARN [alerts] pi-media temperature threshold evaluated (72.4 C)",
      "[TS] INFO [rollups] hourly rollup upsert 4 rows ok",
    ],
    file_syslog: [
      "[TS] HOST systemd[1]: Started Daily apt download activities.",
      "[TS] HOST kernel: [14829.112] nvme0n1: SMART health nominal (41C)",
      "[TS] HOST sshd[2410]: Accepted publickey for pi from 192.0.2.10 port 51204 ssh2",
      "[TS] HOST cron[2490]: (pi) CMD (/home/pi/bin/health-check.sh password=hunter2)",
      "[TS] HOST pideck-agent[1102]: GET /api/agent/sample 200 4ms",
    ],
    journal_pideck_agent: [
      "[TS] HOST pideck-agent[1102]: INFO agent listening on 192.0.2.20:5016 (read-only)",
      "[TS] HOST pideck-agent[1102]: INFO authenticated hub request Bearer abc.def.ghi",
      "[TS] HOST pideck-agent[1102]: INFO GET /api/metrics/ram 200 2ms",
      "[TS] HOST pideck-agent[1102]: INFO GET /api/services 200 18ms",
    ],
    journal_media_sync: [
      "[TS] pi-media media-sync[3912]: INFO starting library scan on /srv/media",
      "[TS] pi-media media-sync[3912]: WARN db reconnect password=hunter2 retry=1",
      "[TS] pi-media media-sync[3912]: ERROR mount /srv/media/archive read-only; aborting sync",
      "[TS] pi-media systemd[1]: media-sync.service: Main process exited, code=exited, status=1/FAILURE",
    ],
    docker_plex: [
      "[TS] INFO [Transcoder] Hardware decode active (VAAPI) session=4412",
      "[TS] INFO [Scanner] Checked 1,420 items in 0.8s",
      "[TS] WARN [Metadata] Upstream lookup slow (1.4s), token=demo_tok_9981",
      "[TS] SUCCESS [Backup] Database integrity check passed",
    ],
    docker_caddy: [
      "[TS] INFO tls.obtain certificate valid for 64d domain=pideck.example.com",
      "[TS] INFO http.log.access GET /healthz status=204 latency=1.2ms",
      "[TS] WARN http.handlers.reverse_proxy upstream slow retry=1 Bearer abc.def.ghi",
    ],
    docker_backups: [
      "[TS] INFO [backup] snapshot /volume1/photos started (93.4% used)",
      "[TS] WARN [backup] volume1 free space below 10% threshold; password=hunter2",
      "[TS] INFO [backup] verified 24,110 chunks in 14.2s",
    ],
    app_backup: [
      "[TS] INFO [backup] starting nightly archive to /var/backups/pideck",
      "[TS] INFO [backup] pg_dump completed (18.4 MB) password=hunter2",
      "[TS] SUCCESS [backup] checksum verified; retention kept 14 archives",
      "[TS] WARN [backup] remote upload retried once after transient DNS timeout",
    ],
  };

  const pool = templates[sourceId] ?? templates.file_syslog;
  const hostName = hostId === "local" ? "hub" : hostId;
  const out: string[] = [];
  const stepMs = 4000;
  for (let i = 0; i < count; i++) {
    const ts = isoSec(minuteBase - (count - 1 - i) * stepMs);
    const tpl = i === count - 3
      ? pool.find((t) => t.includes("password=") || t.includes("Bearer")) ?? pool[i % pool.length]
      : pool[Math.floor(rng() * pool.length)];
    out.push(tpl.replace(/\[TS\]/g, ts).replace(/HOST/g, hostName));
  }
  return out;
}

function matchFilter(line: string, filter: string): boolean {
  const f = filter.trim();
  if (!f) return true;
  if (f.length >= 2 && f.startsWith("/") && f.endsWith("/")) {
    try {
      return new RegExp(f.slice(1, -1), "i").test(line);
    } catch {
      return false;
    }
  }
  return line.toLowerCase().includes(f.toLowerCase());
}

/** Local hub logs list for GET /api/hostlogs. */
export function getDemoHostLogs(nowMs: number): DemoHostLogEntry[] {
  const mtime = new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString();
  return [
    { id: "nginx_access", name: "access.log", label: "Nginx Access Log", path: "/var/log/nginx/access.log", size: 248_320, mtime, source: "nginx" },
    { id: "nginx_access_log_2_gz", name: "access.log.2.gz", label: "Nginx Access (2)", path: "/var/log/nginx/access.log.2.gz", size: 21_870, mtime, source: "nginx", gz: true },
    { id: "nginx_error", name: "error.log", label: "Nginx Error Log", path: "/var/log/nginx/error.log", size: 18_940, mtime, source: "nginx" },
    { id: "pm2_pideck_out", name: "pideck-out.log", label: "PM2 PiDeck Output", path: "/home/pi/.pm2/logs/pideck-out.log", size: 112_640, mtime, source: "pm2" },
    { id: "app_backup", name: "backup.log", label: "Nightly Backup Log", path: "/home/pi/logs/backup.log", size: 42_110, mtime, source: "home" },
    { id: "journal_pideck", name: "pideck · journal", label: "pideck · journal", path: "", size: 0, mtime, source: "journal" },
    { id: "docker_caddy", name: "caddy", label: "caddy", path: "", size: 0, mtime, source: "docker" },
  ];
}

/** Local hub log content for GET /api/hostlogs/:id?tail=&grep=. */
export function getDemoHostLogContent(
  logId: string,
  nowMs: number,
  seed: number,
  tail = 200,
  grep = "",
): { text: string; redacted: number; truncated: boolean } | null {
  const entry = getDemoHostLogs(nowMs).find((l) => l.id === logId);
  if (!entry) return null;
  const totalLines = Math.min(Math.max(tail, 40), 2000);
  const raw = generateRawLines("local", logId, nowMs, seed, totalLines);
  let redacted = 0;
  const processed: string[] = [];
  for (const r of raw) {
    const res = redactDemoLine(r);
    // Redact BEFORE filter so filters can never probe secrets.
    if (matchFilter(res.line, grep)) {
      redacted += res.count;
      processed.push(res.line);
    }
  }
  const sliced = processed.slice(-tail);
  return {
    text: sliced.join("\n"),
    redacted,
    truncated: processed.length > tail,
  };
}

/** GET /api/hostlogs/:id/search?q= over the 2,000 lines a demo log has. */
export function searchDemoHostLog(logId: string, nowMs: number, seed: number, q: string): DemoLogSearch | null {
  const all = getDemoHostLogContent(logId, nowMs, seed, 2000);
  if (!all) return null;
  const lines = all.text.split("\n");
  const matches = lines.flatMap((text, i) => (matchFilter(text, q) ? [{ line: i + 1, text }] : []));
  return { matches: matches.slice(0, 1000), more: matches.length > 1000, scanned: lines.length, stopped: null };
}

/** Remote agent log sources for GET /api/agent/logs. */
export function getDemoAgentLogSources(hostId: DemoHostId, nowMs: number): {
  sources: DemoAgentLogSource[];
  docker: { enabled: boolean; reachable: boolean; hint?: string };
} {
  const mtime = new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString();
  if (hostId === "pi-media") {
    return {
      sources: [
        { id: "file_syslog", label: "Syslog", kind: "file", readable: true, size: 512_000, mtime },
        { id: "journal_pideck_agent", label: "pideck-agent", kind: "journal", readable: true },
        { id: "journal_media_sync", label: "media-sync", kind: "journal", readable: true },
        { id: "docker_plex", label: "plex", kind: "docker", readable: true, state: "running", image: "lscr.io/linuxserver/plex:latest" },
      ],
      docker: { enabled: true, reachable: true },
    };
  }
  if (hostId === "vps-edge") {
    return {
      sources: [
        { id: "file_syslog", label: "Syslog", kind: "file", readable: true, size: 194_200, mtime },
        { id: "journal_pideck_agent", label: "pideck-agent", kind: "journal", readable: true },
        { id: "docker_caddy", label: "caddy", kind: "docker", readable: true, state: "running", image: "caddy:2-alpine" },
      ],
      docker: { enabled: true, reachable: true },
    };
  }
  if (hostId === "nas") {
    return {
      sources: [
        { id: "file_syslog", label: "DSM Messages", kind: "file", readable: true, size: 328_400, mtime },
        { id: "docker_backups", label: "restic-backup", kind: "docker", readable: true, state: "running", image: "restic/restic:0.17" },
        { id: "docker_plex", label: "media-server", kind: "docker", readable: true, state: "running", image: "lscr.io/linuxserver/plex:latest" },
      ],
      docker: { enabled: true, reachable: true },
    };
  }
  return {
    sources: [
      { id: "file_syslog", label: "Syslog", kind: "file", readable: true, size: 224_000, mtime },
      { id: "journal_pideck_agent", label: "pideck-agent", kind: "journal", readable: true },
    ],
    docker: { enabled: true, reachable: true },
  };
}

/** Remote agent log tail for GET /api/agent/logs/:id?lines=&filter=. */
export function getDemoAgentLogTail(
  hostId: DemoHostId,
  sourceId: string,
  nowMs: number,
  seed: number,
  lines = 200,
  filter = "",
): DemoAgentLogTail | null {
  const src = getDemoAgentLogSources(hostId, nowMs).sources.find((s) => s.id === sourceId);
  if (!src) return null;
  const clamped = Math.min(Math.max(lines, 1), 2000);
  const raw = generateRawLines(hostId, sourceId, nowMs, seed, Math.max(clamped, 60));
  let redacted = 0;
  const matched: { line: string; wasRedacted: boolean }[] = [];
  for (const r of raw) {
    const res = redactDemoLine(r);
    if (matchFilter(res.line, filter)) {
      redacted += res.count;
      matched.push({ line: res.line, wasRedacted: res.count > 0 });
    }
  }
  const sliced = matched.slice(-clamped);
  const redactedLines: number[] = [];
  sliced.forEach((item, idx) => {
    if (item.wasRedacted) redactedLines.push(idx);
  });
  return {
    id: src.id,
    label: src.label,
    lines: sliced.map((x) => x.line),
    truncated: matched.length > clamped,
    redacted,
    redactedLines,
  };
}
