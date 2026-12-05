// Hub-only APIs for every host (docs/plans/multi-host-h2.md › API), all
// served from the hub's database and memory, never proxied:
//   GET /api/history?host=<id>&range=15m|1h|6h|24h|3d|7d   (3d/7d bucket-averaged; + /api/system/history = local)
//   GET /api/alerts?host=<id|all>                    (+ /api/system/alerts  = local, 2.4 shape)
//   GET /api/overview                                (one request for the /hosts page)
import type { Express, RequestHandler } from "express";
import type { HubRuntime } from "../runtime";
import type { Alert } from "../services/alerts";
import { compactServices, localServices, type CompactService } from "../services/systemd";
import { downsampleRows, historyStore, isRangeId, RANGE_BUCKET_MS, RANGES_MS, ROLLUP_RANGES, utcCutoff, type HistoryStore } from "../services/history";
import { rollupStore, type RollupStore } from "../services/rollups";
import { activeQuietWindows, isQuiet, quietUntilForHost, type QuietWindowView } from "../services/alert-policies";

/** Resolved alerts stay listed this long (so the UI can toast "resolved"). */
export const RECENT_RESOLVED_MS = 60 * 60_000;

export type AlertView = {
  id: number;
  hostId: string;
  hostLabel: string;
  type: string;
  severity: string;
  message: string;
  startedAt: string;
  resolvedAt: string | null;
  suppressed: boolean;
};

/** The overview chip: listed units ok of listed, and what's failed or down (listed or not). null = nothing known. */
export type ServiceSummary = { listed: number; ok: number; failed: string[]; down: string[] };
export function serviceSummary(list: CompactService[] | undefined): ServiceSummary | null {
  if (!list) return null;
  const name = (s: CompactService) => `${s.unit}${s.user ? " (user)" : ""}`;
  const listed = list.filter((s) => s.listed);
  return {
    listed: listed.length,
    ok: listed.filter((s) => s.health === "ok").length,
    failed: list.filter((s) => s.health === "fail").map(name),
    down: listed.filter((s) => s.health === "warn").map(name),
  };
}

export function registerFleetRoutes(
  app: Express,
  requireAuth: RequestHandler,
  rt: Pick<HubRuntime, "hostHub" | "alerts" | "lastSample" | "historyHours"> & Partial<Pick<HubRuntime, "lastServices" | "rollupDays">>,
  {
    history = historyStore,
    rollups = rollupStore,
    now = Date.now,
    localServiceList = async () => compactServices(await localServices().get()),
    quietWindows = activeQuietWindows,
  }: {
    history?: Pick<HistoryStore, "range" | "latestPerHost">;
    rollups?: Pick<RollupStore, "range">;
    now?: () => number;
    /** The hub's own units, read live (cached 10 s): the overview works with the sampler off too. */
    localServiceList?: () => Promise<CompactService[] | undefined>;
    quietWindows?: (at: Date) => Promise<QuietWindowView[]>;
  } = {},
) {
  const known = (id: unknown): id is string => typeof id === "string" && (id === "local" || rt.hostHub.has(id));
  const view = (a: Alert): AlertView => ({
    id: a.id, hostId: a.hostId, hostLabel: rt.hostHub.label(a.hostId), type: a.type, severity: a.severity, message: a.message,
    startedAt: a.startedAt.toISOString(), resolvedAt: a.resolvedAt ? a.resolvedAt.toISOString() : null, suppressed: false,
  });
  const keepMs = () => rt.historyHours * 3_600_000;
  const rollupKeepMs = () => (rt.rollupDays ?? 90) * 86_400_000;

  app.get("/api/history", requireAuth, async (req, res) => {
    const host = req.query.host ?? "local";
    if (!known(host)) return res.status(404).json({ message: "No such host" });
    const range = req.query.range ?? "24h";
    if (!isRangeId(range)) return res.status(400).json({ message: "range must be 15m, 1h, 6h, 24h, 3d, 7d, 30d or 90d" });
    try {
      if (ROLLUP_RANGES.has(range)) {
        const since = new Date(now() - Math.min(RANGES_MS[range], rollupKeepMs()));
        const rolled = await rollups.range(host, since);
        if (rolled.length > 0 || range !== "7d") {
          return res.json(rolled);
        }
      }
      const rows = await history.range(host, utcCutoff(Math.min(RANGES_MS[range], keepMs()), now()));
      const bucket = RANGE_BUCKET_MS[range];
      res.json(bucket ? downsampleRows(rows, bucket) : rows);
    } catch (error) {
      console.error("[history]", error);
      res.status(500).json({ message: "Failed to read history" });
    }
  });

  // 2.4 alias: the hub's own history, everything kept.
  app.get("/api/system/history", requireAuth, async (_req, res) => {
    try {
      res.json(await history.range("local", utcCutoff(keepMs(), now())));
    } catch (error) {
      console.error("System history error:", error);
      res.status(500).json({ message: "Failed to get system historical data" });
    }
  });

  app.get("/api/alerts", requireAuth, async (req, res) => {
    const host = req.query.host ?? "all";
    if (host !== "all" && !known(host)) return res.status(404).json({ message: "No such host" });
    try {
      const quiet = await quietWindows(new Date(now()));
      const recent = await rt.alerts.listRecent(new Date(now() - RECENT_RESOLVED_MS));
      res.json(recent.filter((a) => host === "all" || a.hostId === host).map((a) => ({ ...view(a), suppressed: !a.resolvedAt && isQuiet(quiet, a.hostId) })));
    } catch (error) {
      console.error("[alerts]", error);
      res.status(500).json({ message: "Failed to read alerts" });
    }
  });

  // 2.4 alias: the hub's own open alerts in the old shape.
  app.get("/api/system/alerts", requireAuth, (_req, res) => {
    res.json(rt.alerts.openAlerts("local").map((a) => ({ id: String(a.id), message: a.message, timestamp: a.startedAt.toISOString(), type: a.type })));
  });

  app.get("/api/overview", requireAuth, async (_req, res) => {
    try {
      const hosts = await rt.hostHub.list();
      const quiet = await quietWindows(new Date(now()));
      const needDb = hosts.some((h) => !rt.lastSample.has(h.id));
      const latest = needDb ? await history.latestPerHost().catch(() => new Map()) : new Map();
      const localSvc = await localServiceList().catch(() => undefined);
      const servicesOf = (id: string) => (id === "local" ? localSvc : rt.lastServices?.get(id));
      const hourAgo = utcCutoff(3_600_000, now());
      const sparklines = new Map<string, number[]>();
      await Promise.all(
        hosts.map(async (h) => {
          const hist = await history.range(h.id, hourAgo).catch(() => []);
          const cpus = hist.map((r) => r.cpuUsage).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
          if (cpus.length < 2) return;
          const step = Math.max(1, Math.floor(cpus.length / 12));
          const pts: number[] = [];
          for (let i = 0; i < cpus.length; i += step) pts.push(cpus[i]);
          if (pts[pts.length - 1] !== cpus[cpus.length - 1]) pts.push(cpus[cpus.length - 1]);
          sparklines.set(h.id, pts);
        }),
      );
      res.json({
        generatedAt: new Date(now()).toISOString(),
        historyHours: rt.historyHours,
        rollupDays: rt.rollupDays ?? 90,
        hosts: hosts.map((h) => {
          const mem = rt.lastSample.get(h.id);
          const row = latest.get(h.id);
          const sample = mem
            ? { at: mem.at, cpu: mem.cpu, memory: mem.memory, temperature: mem.temperature, diskUsage: mem.diskUsage, rxKBs: mem.rxKBs, txKBs: mem.txKBs }
            : row
              ? { at: row.timestamp, cpu: row.cpuUsage, memory: row.memoryUsage, temperature: row.temperature, diskUsage: null, rxKBs: row.networkRx, txKBs: row.networkTx }
              : null;
          return {
            ...h, sample, cpuSparkline: sparklines.get(h.id) ?? [], quietUntil: quietUntilForHost(quiet, h.id)?.toISOString() ?? null,
            alerts: rt.alerts.openAlerts(h.id).map((a) => ({ ...view(a), suppressed: isQuiet(quiet, h.id) })),
            servicesSummary: serviceSummary(servicesOf(h.id)),
          };
        }),
      });
    } catch (error) {
      console.error("[overview]", error);
      res.status(500).json({ message: "Failed to build the overview" });
    }
  });
}
