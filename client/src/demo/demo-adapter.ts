// In-browser API adapter for /demo (WP3).
// Answers every /api/* GET from shared/demo-fleet using the live browser clock
// (never sends cookies or network requests). Mutations show a read-only toast
// and change nothing.
import {
  DEFAULT_DEMO_SEED,
  getDemoAgentInfo,
  getDemoAgentLogSources,
  getDemoAgentLogTail,
  getDemoAlertPolicies,
  getDemoAlerts,
  getDemoCpuFreq,
  getDemoCronJobs,
  getDemoDocker,
  getDemoFilesystems,
  getDemoFirewallStatus,
  getDemoHistory,
  getDemoHostLogContent,
  getDemoHostLogs,
  getDemoHosts,
  getDemoInventory,
  getDemoIpConfig,
  getDemoListeningPorts,
  getDemoMounts,
  getDemoNvme,
  getDemoOverview,
  getDemoPm2,
  getDemoPowerStatus,
  getDemoRam,
  getDemoServices,
  getDemoSwap,
  getDemoSystemInfo,
  getDemoThermalZones,
  getDemoTopProcesses,
  hostAvailabilityAt,
  normalizeDemoHostId,
  searchDemoHostLog,
  demoHostModel,
  isScaleHostId,
  DEMO_HOSTS_DEFAULT,
  type DemoHistoryRange,
  type DemoHostId,
} from "@shared/demo-fleet";
import type { ApiInterceptor } from "@/lib/queryClient";
import { toast } from "@/hooks/use-toast";

const VALID_RANGES = new Set<DemoHistoryRange>(["15m", "1h", "6h", "24h", "3d", "7d", "30d", "90d"]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function handleHostEndpoint(hostId: DemoHostId, subPath: string, search: URLSearchParams, nowMs: number, seed: number): Response {
  // Remote hosts that are currently offline return the hub's exact 502 shape.
  if (hostId !== "local") {
    const avail = hostAvailabilityAt(hostId, nowMs);
    if (!avail.online) {
      return jsonResponse({ offline: true, host: hostId, lastSeen: new Date(avail.lastSeenMs).toISOString() }, 502);
    }
  }

  switch (subPath) {
    case "/system/info":
      return jsonResponse(getDemoSystemInfo(hostId, nowMs, seed));
    case "/metrics/ram":
      return jsonResponse(getDemoRam(hostId, nowMs, seed));
    case "/metrics/swap":
      return jsonResponse(getDemoSwap(hostId, nowMs, seed));
    case "/metrics/cpu-freq":
      return jsonResponse(getDemoCpuFreq(hostId, nowMs, seed));
    case "/metrics/top-processes":
      return jsonResponse(getDemoTopProcesses(hostId, nowMs, seed));
    case "/metrics/filesystems":
      return jsonResponse(getDemoFilesystems(hostId, nowMs, seed));
    case "/metrics/mounts":
      return jsonResponse(getDemoMounts(hostId));
    case "/metrics/nvme":
      return jsonResponse(getDemoNvme(hostId, nowMs, seed));
    case "/metrics/thermal-zones":
      return jsonResponse(getDemoThermalZones(hostId, nowMs, seed));
    case "/metrics/power-status":
      return jsonResponse(getDemoPowerStatus(hostId));
    case "/metrics/ip-config":
      return jsonResponse(getDemoIpConfig(hostId));
    case "/metrics/listening-ports":
      return jsonResponse(getDemoListeningPorts(hostId));
    case "/metrics/firewall-status":
      return jsonResponse(getDemoFirewallStatus(hostId));
    case "/reboot-check":
      return jsonResponse({ rebootRequired: false });
    case "/docker/containers":
      return jsonResponse(getDemoDocker(hostId, nowMs));
    case "/pm2/processes":
      return jsonResponse(getDemoPm2(hostId));
    case "/services":
      return jsonResponse(getDemoServices(hostId, nowMs));
    case "/agent/info":
      return jsonResponse(getDemoAgentInfo(hostId, true));
    case "/agent/logs":
      return jsonResponse(getDemoAgentLogSources(hostId, nowMs));
    default: {
      const logMatch = /^\/agent\/logs\/([a-z0-9_-]{1,64})$/.exec(subPath);
      if (logMatch) {
        const lines = Number(search.get("lines") || 200);
        const filter = search.get("filter") || "";
        const tail = getDemoAgentLogTail(hostId, logMatch[1], nowMs, seed, Number.isFinite(lines) ? lines : 200, filter);
        if (!tail) return jsonResponse({ message: "Unknown log source" }, 404);
        return jsonResponse(tail);
      }
      return jsonResponse({ message: "Not found" }, 404);
    }
  }
}

export function createDemoAdapter(
  opts: { clock?: () => number; seed?: number; notifyReadOnly?: () => void; hosts?: number } = {},
): ApiInterceptor {
  const clock = opts.clock ?? (() => Date.now());
  const seed = opts.seed ?? DEFAULT_DEMO_SEED;
  // ?hosts=N scale mode (S6): clamped by the caller; default is the 4-host fleet.
  const hostCount = opts.hosts ?? DEMO_HOSTS_DEFAULT;
  const notifyReadOnly =
    opts.notifyReadOnly ??
    (() => {
      toast({
        title: "Demo is read-only",
        description: "Actions and settings changes are disabled in the synthetic demo.",
      });
    });

  return async (method: string, rawUrl: string, body?: unknown): Promise<Response> => {
    const nowMs = clock();
    const parsed = new URL(rawUrl, "http://demo.local");
    const pathname = parsed.pathname;
    const search = parsed.searchParams;

    // Mutations in demo mode: diagnostics export returns synthetic JSON; all other writes toast read-only.
    if (method !== "GET" && method !== "HEAD") {
      if (method === "POST" && pathname === "/api/diagnostics/bundle") {
        const reqBody = (body && typeof body === "object" ? body : {}) as { hostId?: string; hours?: number };
        const hostId = normalizeDemoHostId(reqBody.hostId ?? "local") ?? "local";
        const bundle = {
          manifest: { format: "pideck-diagnostic-bundle", version: 1, synthetic: true, generatedAt: new Date(nowMs).toISOString(), hostId, timeRangeHours: reqBody.hours ?? 24 },
          host: getDemoHosts(nowMs).find((h) => h.id === hostId) ?? null,
          alerts: getDemoAlerts(nowMs, seed, hostId),
        };
        return jsonResponse(bundle, 200);
      }
      notifyReadOnly();
      return jsonResponse({ ok: true, demo: true, message: "Demo is read-only" }, 200);
    }

    // Auth / hub-level endpoints
    if (pathname === "/api/auth/me") {
      return jsonResponse({
        authenticated: true,
        userId: 0,
        authMethod: "demo",
        historyHours: 24,
        rollupDays: 90,
      });
    }
    if (pathname === "/api/health") {
      return jsonResponse({ status: "ok", database: "synthetic", schemaReady: true });
    }
    if (pathname === "/api/hosts") {
      return jsonResponse(getDemoHosts(nowMs, hostCount));
    }
    if (pathname === "/api/overview") {
      return jsonResponse(getDemoOverview(nowMs, seed, hostCount));
    }
    if (pathname === "/api/alerts") {
      const host = search.get("host") || "all";
      return jsonResponse(getDemoAlerts(nowMs, seed, host));
    }
    if (pathname === "/api/alerts/history" || pathname === "/api/alerts/history.csv") {
      const demo = await import("./demo-alert-history"); // only when someone opens the tab
      if (pathname.endsWith(".csv")) return new Response(demo.getDemoAlertCsv(search, nowMs, seed, hostCount), { headers: { "Content-Type": "text/csv; charset=utf-8" } });
      return jsonResponse(demo.getDemoAlertHistory(search, nowMs, seed, hostCount));
    }
    if (/^\/api\/audit(\.csv|\.ndjson)?$/.test(pathname)) {
      const demo = await import("./demo-audit");
      if (pathname === "/api/audit") return jsonResponse(demo.getDemoAudit(search, nowMs, seed));
      return new Response(demo.getDemoAuditExport(search, pathname.endsWith(".csv") ? "csv" : "ndjson", nowMs, seed));
    }
    if (pathname === "/api/system/alerts") {
      return jsonResponse(
        getDemoAlerts(nowMs, seed, "local")
          .filter((a) => a.resolvedAt === null)
          .map((a) => ({ id: String(a.id), message: a.message, timestamp: a.startedAt, type: a.type })),
      );
    }
    if (pathname === "/api/system/history") {
      return jsonResponse(getDemoHistory("local", "24h", nowMs, seed));
    }
    if (pathname === "/api/history") {
      const hostId = normalizeDemoHostId(search.get("host") || "local");
      if (!hostId) return jsonResponse({ message: "No such host" }, 404);
      const rawRange = (search.get("range") || "24h") as DemoHistoryRange;
      const range: DemoHistoryRange = VALID_RANGES.has(rawRange) ? rawRange : "24h";
      return jsonResponse(getDemoHistory(hostId, range, nowMs, seed));
    }
    if (pathname === "/api/alert-policies") {
      return jsonResponse(getDemoAlertPolicies());
    }
    if (pathname === "/api/quiet-windows") {
      return jsonResponse([]);
    }
    if (pathname === "/api/inventory") {
      return jsonResponse(getDemoInventory(nowMs));
    }
    if (pathname === "/api/notifications/channels") {
      return jsonResponse({
        channels: [
          {
            id: 1,
            name: "Ops ntfy (synthetic)",
            type: "ntfy",
            url: "https://ntfy.example.org/pideck-fleet",
            hasSecret: true,
            enabled: true,
            createdAt: new Date(nowMs - 86_400_000 * 7).toISOString(),
            updatedAt: new Date(nowMs - 86_400_000 * 2).toISOString(),
          },
          {
            id: 2,
            name: "Uptime Kuma (synthetic)",
            type: "kuma",
            url: "https://status.example.org/api/push/",
            hasSecret: true,
            enabled: true,
            createdAt: new Date(nowMs - 86_400_000 * 3).toISOString(),
            updatedAt: new Date(nowMs - 86_400_000 * 3).toISOString(),
          },
        ],
      });
    }
    if (pathname === "/api/notifications/deliveries") {
      return jsonResponse({
        deliveries: [
          {
            id: 1,
            channelId: 1,
            channelName: "Ops ntfy (synthetic)",
            alertId: 101,
            event: "opened",
            hostId: "pi-media",
            alertType: "service:media-sync.service",
            status: "sent",
            httpStatus: 200,
            attempts: 1,
            error: null,
            createdAt: new Date(nowMs - 15 * 60_000).toISOString(),
          },
          {
            id: 2,
            channelId: 2,
            channelName: "Uptime Kuma (synthetic)",
            alertId: null,
            event: "state",
            hostId: "fleet",
            alertType: "1 open",
            status: "sent",
            httpStatus: 200,
            attempts: 1,
            error: null,
            createdAt: new Date(nowMs - 15 * 60_000 + 2_000).toISOString(),
          },
        ],
      });
    }
    if (pathname === "/api/cron/jobs") {
      return jsonResponse(getDemoCronJobs());
    }
    if (pathname === "/api/system/update") {
      return jsonResponse({ state: "idle", log: null });
    }
    if (pathname === "/api/hostlogs") {
      return jsonResponse(getDemoHostLogs(nowMs));
    }
    const wholeLog = /^\/api\/hostlogs\/([a-z0-9_-]{1,64})\/(download|search|follow)$/.exec(pathname);
    if (wholeLog?.[2] === "follow") {
      const tail = Number(search.get("tail")) || 1000;
      const now = getDemoHostLogContent(wholeLog[1], nowMs, seed, tail, search.get("grep") ?? "");
      if (!now) return jsonResponse({ message: "Log not found" }, 404);
      const { text, redacted, truncated } = now;
      // Demo lines are made up anew every minute: then all of them are new.
      const cursor = String(Math.floor(nowMs / 60_000));
      const unchanged = search.get("after") === cursor;
      const lines = unchanged || !text ? [] : text.split("\n");
      return jsonResponse({ lines, pending: [], redacted: unchanged ? 0 : redacted, pendingRedacted: 0, unchanged, restarted: !unchanged && search.has("after") ? "expired" : null, truncated, cursor });
    }
    if (wholeLog) {
      const body = wholeLog[2] === "search"
        ? searchDemoHostLog(wholeLog[1], nowMs, seed, search.get("q") ?? "")
        : getDemoHostLogContent(wholeLog[1], nowMs, seed, 2000);
      if (!body) return jsonResponse({ message: "Log not found" }, 404);
      return "matches" in body ? jsonResponse(body) : new Response(`${body.text}\n`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    const localLogMatch = /^\/api\/hostlogs\/([a-z0-9_-]{1,64})$/.exec(pathname);
    if (localLogMatch) {
      const tail = Number(search.get("tail") || 200);
      const grep = search.get("grep") || "";
      const res = getDemoHostLogContent(localLogMatch[1], nowMs, seed, Number.isFinite(tail) ? tail : 200, grep);
      if (!res) return jsonResponse({ message: "Log not found" }, 404);
      return new Response(res.text, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-PiDeck-Redacted": String(res.redacted),
          "X-PiDeck-Truncated": res.truncated ? "1" : "0",
        },
      });
    }

    // Remote host proxy: /api/hosts/:hostId/...
    const remoteMatch = /^\/api\/hosts\/([a-z0-9-]{1,32})(\/.*)$/.exec(pathname);
    if (remoteMatch) {
      const raw = remoteMatch[1];
      // Scale hosts (?hosts=N) serve their fixture model's data under their own id.
      const hostId = normalizeDemoHostId(raw) ?? (isScaleHostId(raw) ? demoHostModel(raw) : null);
      if (!hostId || hostId === "local") return jsonResponse({ message: "No such host" }, 404);
      return handleHostEndpoint(hostId, remoteMatch[2], search, nowMs, seed);
    }

    // Local host endpoints: /api/...
    if (pathname.startsWith("/api/")) {
      return handleHostEndpoint("local", pathname.slice(4), search, nowMs, seed);
    }

    return jsonResponse({ message: "Not found" }, 404);
  };
}
