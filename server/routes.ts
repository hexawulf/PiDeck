// Top-level Express API route wiring (delegates handlers to server/routes/*).
import type { Express } from "express";
import { createServer, type Server } from "http";

import nvmeRouter from "./routes/nvme";
import systemRouter, { rebootCheckHandler } from "./routes/system";
import metricsRouter from "./routes/metrics";
import networkRouter from "./routes/network";
import dockerRouter from "./routes/docker";
import pm2Router from "./routes/pm2";
import hostLogsRouter from "./routes/hostLogs";
import thermalZonesRouter from "./routes/thermalZones";
import powerStatusRouter from "./routes/powerStatus";
import { createSystemUpdateHandler, createSystemUpdateStatusHandler } from "./routes/system-update";
import { updateRunner } from "./services/system-update";
import { servicesHandler } from "./routes/services";
import { registerFleetRoutes } from "./routes/fleet";
import { registerAlertPolicyRoutes } from "./routes/alert-policies";
import { registerAuditRoutes } from "./routes/audit";
import { registerAlertHistoryRoutes } from "./routes/alert-history";
import { hubNotifications } from "./services/notifications";
import { registerNotificationRoutes } from "./routes/notifications";
import { registerInventoryRoutes } from "./routes/inventory";
import { registerDiagnosticRoutes } from "./routes/diagnostics";
import { createHealthHandler } from "./routes/health";
import { createChangePasswordHandler, registerAuthRoutes } from "./routes/auth";
import { registerHostProxyRoutes } from "./routes/hosts";
import { registerAppActionRoutes } from "./routes/apps";
import { registerCronRoutes } from "./routes/cron";
import { createLiveReader, registerStreamRoute } from "./routes/stream";
import { createLiveChannel } from "./services/live-channel";
import { rateLimitLogin } from "./middleware/rateLimitLogin";
import { requireSameOrigin } from "./middleware/sameOrigin";
import { hubRuntime } from "./runtime";
import { schemaReady } from "./db-schema";
import { pool } from "./storage";

export { createChangePasswordHandler };

export async function registerRoutes(app: Express): Promise<Server> {
  // Cache-Control headers for all API responses
  app.use((req, res, next) => {
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  // CSRF guard: every state-changing /api request must come from PiDeck's own origin.
  app.use("/api", requireSameOrigin());

  // Health (public): database reachable and schema migrated (PD-21).
  app.get("/api/health", createHealthHandler({ ping: () => pool.query("SELECT 1"), schemaReady }));

  const runtime = hubRuntime();
  const requireAuth = registerAuthRoutes(app, runtime);

  // Single fail-closed barrier for all /api/* routes mounted below public auth/health routes.
  app.use("/api", requireAuth);

  // Protected host metric & resource routers
  app.use("/api", requireAuth, systemRouter);
  app.use("/api", requireAuth, metricsRouter);
  app.use("/api", requireAuth, networkRouter);
  app.use("/api", requireAuth, dockerRouter);
  app.use("/api", requireAuth, pm2Router);
  app.use("/api/hostlogs", requireAuth, hostLogsRouter);
  app.get("/api/metrics/thermal-zones", requireAuth, thermalZonesRouter);
  app.get("/api/metrics/power-status", requireAuth, powerStatusRouter);
  app.get("/api/metrics/nvme", requireAuth, nvmeRouter);

  // Multi-host fleet, alerting, notifications, inventory, diagnostics, proxy
  registerAlertPolicyRoutes(app, requireAuth, runtime.hostHub, Date.now, () => hubNotifications().releaseQuieted(runtime.alerts.openAlerts(), runtime.hostHub.label));
  registerAuditRoutes(app, requireAuth);
  registerAlertHistoryRoutes(app, requireAuth, runtime.hostHub);
  registerNotificationRoutes(app, requireAuth);
  registerInventoryRoutes(app, requireAuth);
  registerDiagnosticRoutes(app, requireAuth, runtime);
  registerFleetRoutes(app, requireAuth, runtime);
  registerHostProxyRoutes(app, requireAuth, runtime.hostHub);

  // Live channel (S3): pushes the values above to open pages
  const live = createLiveChannel({ read: createLiveReader(runtime) });
  runtime.live = live;
  registerStreamRoute(app, requireAuth, live, (id) => runtime.hostHub.has(id));

  // Local hub actions & utilities
  app.post("/api/system/update", requireAuth, createSystemUpdateHandler({ runner: updateRunner() }));
  app.get("/api/system/update", requireAuth, createSystemUpdateStatusHandler({ runner: updateRunner() }));
  app.get("/api/reboot-check", requireAuth, rebootCheckHandler);
  app.get("/api/services", requireAuth, servicesHandler);
  registerAppActionRoutes(app, requireAuth);
  registerCronRoutes(app, requireAuth);
  app.post("/api/auth/change-password", requireAuth, rateLimitLogin, createChangePasswordHandler({ endStreams: () => live.closeAll() }));

  return createServer(app);
}
