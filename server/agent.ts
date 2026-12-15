// PIDECK_MODE=agent — the read-only PiDeck agent (docs/plans/multi-host.md).
//
//   request ─► bearer token (sha256, timingSafeEqual; 429 after repeated
//              failures per address) ─► GET + exact allowlist path?
//              ─► the hub's own handlers for that path ─► JSON
//
// JSON only: no sessions, no login, no static files, no sampler, and no
// import of ./storage or a database connection (tests/unit/agent.test.ts).
import os from "node:os";
import { hostName } from "./services/host-view";
import express, { type NextFunction, type Request, type Response } from "express";
import { agentAllows, AGENT_PATHS } from "./agent-api";
import { openApiValidateMiddleware, openApiValidationEnabled } from "./openapi-validate";
import { agentAuth, createFailureLimiter } from "./middleware/agentAuth";
import { PIDECK_VERSION } from "./version";
import { readCounters } from "./services/counters";
import systemRouter, { rebootCheckHandler } from "./routes/system";
import metricsRouter from "./routes/metrics";
import networkRouter from "./routes/network";
import dockerRouter from "./routes/docker";
import pm2Router from "./routes/pm2";
import nvmeRouter from "./routes/nvme";
import thermalZonesRouter from "./routes/thermalZones";
import powerStatusRouter from "./routes/powerStatus";
import { LogFilterError } from "./services/log-filter";
import { servicesHandler } from "./routes/services";
import { agentLogConfig, listSources, parseTailQuery, readSource, SourceError, type AgentLogConfig } from "./services/agent-logs/sources";
import {
  DEFAULT_DEMO_SEED,
  getDemoAgentInfo,
  getDemoAgentLogSources,
  getDemoAgentLogTail,
  getDemoAgentSample,
  getDemoCpuFreq,
  getDemoDocker,
  getDemoFilesystems,
  getDemoFirewallStatus,
  getDemoIpConfig,
  getDemoListeningPorts,
  getDemoMounts,
  getDemoNvme,
  getDemoPm2,
  getDemoPowerStatus,
  getDemoRam,
  getDemoServices,
  getDemoSwap,
  getDemoSystemInfo,
  getDemoThermalZones,
  getDemoTopProcesses,
  type DemoFixtureHostId,
} from "@shared/demo-fleet";

export type AgentInfo = {
  version: string;
  protocolVersion: 1;
  hostname: string;
  /** True only when the agent serves synthetic fixture data (PIDECK_AGENT_FIXTURE). */
  fixture?: boolean;
  platform: { os: string; kernel: string; architecture: string };
  /**
   * sample: serves /api/agent/sample, so the hub records history for it (2.5+).
   * logs: serves /api/agent/logs (PIDECK_AGENT_LOGS=on, 2.6+).
   * services: serves /api/services, read-only systemd units (2.8+).
   */
  capabilities: { read: true; sample: true; actions: false; logs: boolean; services: true; paths: readonly string[] };
};

function agentInfo(logs = agentLogConfig(process.env, () => {}).enabled): AgentInfo {
  return {
    version: PIDECK_VERSION,
    protocolVersion: 1,
    hostname: hostName(),
    platform: { os: os.type(), kernel: os.release(), architecture: os.arch() },
    capabilities: { read: true, sample: true, actions: false, logs, services: true, paths: AGENT_PATHS },
  };
}

export function createAgentApp(opts: {
  tokenSha256: string;
  limiter?: ReturnType<typeof createFailureLimiter>;
  /** Remote logs (default: from the environment). */
  logs?: AgentLogConfig;
  /** Synthetic fixture host (only set when BOTH PIDECK_MODE=agent and PIDECK_AGENT_FIXTURE are configured). */
  fixtureHost?: DemoFixtureHostId | null | undefined;
  /** Clock override for fixture agent tests. */
  now?: () => number;
}) {
  const logs = opts.logs ?? agentLogConfig();
  const fixtureHost = opts.fixtureHost ?? null;
  const clock = opts.now ?? Date.now;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false); // nothing sits in front of the agent; req.ip is the peer

  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  // Auth first, so an unauthenticated caller can't even learn which paths exist.
  if (openApiValidationEnabled()) app.use(openApiValidateMiddleware());
  app.use(agentAuth(opts.tokenSha256, opts.limiter));
  app.use((req, res, next) => (agentAllows(req.method, req.path) ? next() : res.status(404).json({ message: "Not found" })));

  if (fixtureHost) {
    // Synthetic fixture mode: serves shared/demo-fleet through the exact same auth and GET allowlist.
    app.get("/api/agent/info", (_req, res) => res.json({ ...getDemoAgentInfo(fixtureHost, true), version: PIDECK_VERSION }));
    app.get("/api/agent/sample", (_req, res) => res.json(getDemoAgentSample(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/agent/logs", (_req, res) => res.json(getDemoAgentLogSources(fixtureHost, clock())));
    app.get<{ id: string }>("/api/agent/logs/:id", (req, res, next) => {
      try {
        const { lines, filter } = parseTailQuery(req.query as Record<string, unknown>);
        const tail = getDemoAgentLogTail(fixtureHost, req.params.id, clock(), DEFAULT_DEMO_SEED, lines, filter ?? "");
        if (!tail) return res.status(404).json({ message: "Unknown log source" });
        res.json(tail);
      } catch (err) {
        if (err instanceof SourceError || err instanceof LogFilterError) return res.status(err.status).json({ message: err.message });
        next(err);
      }
    });
    app.get("/api/system/info", (_req, res) => res.json(getDemoSystemInfo(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/ram", (_req, res) => res.json(getDemoRam(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/swap", (_req, res) => res.json(getDemoSwap(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/cpu-freq", (_req, res) => res.json(getDemoCpuFreq(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/top-processes", (_req, res) => res.json(getDemoTopProcesses(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/filesystems", (_req, res) => res.json(getDemoFilesystems(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/mounts", (_req, res) => res.json(getDemoMounts(fixtureHost)));
    app.get("/api/metrics/nvme", (_req, res) => res.json(getDemoNvme(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/power-status", (_req, res) => res.json(getDemoPowerStatus(fixtureHost)));
    app.get("/api/metrics/thermal-zones", (_req, res) => res.json(getDemoThermalZones(fixtureHost, clock(), DEFAULT_DEMO_SEED)));
    app.get("/api/metrics/firewall-status", (_req, res) => res.json(getDemoFirewallStatus(fixtureHost)));
    app.get("/api/metrics/ip-config", (_req, res) => res.json(getDemoIpConfig(fixtureHost)));
    app.get("/api/metrics/listening-ports", (_req, res) => res.json(getDemoListeningPorts(fixtureHost)));
    app.get("/api/reboot-check", (_req, res) => res.json({ rebootRequired: false }));
    app.get("/api/docker/containers", (_req, res) => res.json(getDemoDocker(fixtureHost, clock())));
    app.get("/api/pm2/processes", (_req, res) => res.json(getDemoPm2(fixtureHost)));
    app.get("/api/services", (_req, res) => res.json(getDemoServices(fixtureHost, clock())));

    app.use((_req, res) => res.status(404).json({ message: "Not found" }));
    app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      console.error("[agent:fixture]", err);
      res.status(500).json({ message: "Internal error" });
    });
    return app;
  }

  app.get("/api/agent/info", (_req, res) => res.json(agentInfo(logs.enabled)));

  // Remote logs (read-only, opt-in): ids map to configured sources only.
  const logsOff = (_req: Request, res: Response, next: NextFunction) => (logs.enabled ? next() : res.status(404).json({ message: "Not found" }));
  app.get("/api/agent/logs", logsOff, async (_req, res, next) => {
    try {
      res.json(await listSources(logs));
    } catch (err) {
      next(err);
    }
  });
  app.get<{ id: string }>("/api/agent/logs/:id", logsOff, async (req, res, next) => {
    try {
      const { lines, filter } = parseTailQuery(req.query as Record<string, unknown>);
      res.json(await readSource(logs, req.params.id, lines, filter));
    } catch (err) {
      if (err instanceof SourceError || err instanceof LogFilterError) return res.status(err.status).json({ message: err.message });
      next(err);
    }
  });
  // Raw counters only (no state kept here): the hub computes the rates.
  app.get("/api/agent/sample", async (_req, res, next) => {
    try {
      res.json(await readCounters());
    } catch (err) {
      next(err);
    }
  });
  // Read-only systemd units (listed in PIDECK_SERVICES + failed ones).
  app.get("/api/services", servicesHandler);
  // The same handlers the hub serves locally (only the allowlisted paths reach them).
  app.use("/api", systemRouter, metricsRouter, networkRouter, dockerRouter, pm2Router);
  app.get("/api/metrics/nvme", nvmeRouter);
  app.get("/api/metrics/thermal-zones", thermalZonesRouter);
  app.get("/api/metrics/power-status", powerStatusRouter);
  app.get("/api/reboot-check", rebootCheckHandler);

  app.use((_req, res) => res.status(404).json({ message: "Not found" }));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[agent]", err);
    res.status(500).json({ message: "Internal error" });
  });
  return app;
}

export function startAgent(cfg: { port: number; bind: string; tokenSha256: string; fixtureHost?: DemoFixtureHostId | null | undefined }) {
  const app = createAgentApp({ tokenSha256: cfg.tokenSha256, fixtureHost: cfg.fixtureHost });
  const server = app.listen(cfg.port, cfg.bind, () => {
    if (cfg.fixtureHost) {
      console.warn("========================================================================");
      console.warn(`[agent] SYNTHETIC FIXTURE AGENT ACTIVE (host=${cfg.fixtureHost}) — NOT REAL HOST DATA`);
      console.warn("========================================================================");
    }
    console.log(`[agent] PiDeck ${PIDECK_VERSION} agent (read-only${cfg.fixtureHost ? `, fixture=${cfg.fixtureHost}` : ""}) on ${cfg.bind}:${cfg.port}`);
    if (!cfg.fixtureHost) {
      const logs = agentLogConfig();
      if (logs.enabled) {
        console.log(`[agent] remote logs on: ${logs.files.length} file(s), ${logs.journal.length} journal unit(s), docker ${logs.docker.enabled ? "on" : "off"}`);
      }
    }
  });
  server.on("error", (err) => {
    console.error("[agent] failed to listen:", err.message);
    process.exit(1);
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    });
  }
  return server;
}
