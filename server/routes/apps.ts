import type { Express, RequestHandler } from "express";
import { Pm2ActionError, SystemService } from "../services/system";
import { sanitizeLogValue } from "../services/log-sanitize";
import { audit } from "../services/audit";
import { auditActor } from "../middleware/audit-actor";

export function registerAppActionRoutes(app: Express, requireAuth: RequestHandler) {
  app.post("/api/docker/containers/:id/restart", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const target = sanitizeLogValue(id, 80);
    try {
      await SystemService.restartDockerContainer(id);
      audit({ area: "docker", action: "restart", fields: { container: target }, result: "ok" }, auditActor(req));
      res.json({ message: "Container restarted successfully" });
    } catch (error) {
      console.error("Restart container error:", error);
      audit({ area: "docker", action: "restart", fields: { container: target }, result: "error", level: "warn" }, auditActor(req));
      res.status(500).json({ message: "Failed to restart container" });
    }
  });

  app.post("/api/docker/containers/:id/stop", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const target = sanitizeLogValue(id, 80);
    try {
      await SystemService.stopDockerContainer(id);
      audit({ area: "docker", action: "stop", fields: { container: target }, result: "ok" }, auditActor(req));
      res.json({ message: "Container stopped successfully" });
    } catch (error) {
      console.error("Stop container error:", error);
      audit({ area: "docker", action: "stop", fields: { container: target }, result: "error", level: "warn" }, auditActor(req));
      res.status(500).json({ message: "Failed to stop container" });
    }
  });

  app.post("/api/docker/containers/:id/start", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const target = sanitizeLogValue(id, 80);
    try {
      await SystemService.startDockerContainer(id);
      audit({ area: "docker", action: "start", fields: { container: target }, result: "ok" }, auditActor(req));
      res.json({ message: "Container started successfully" });
    } catch (error) {
      console.error("Start container error:", error);
      audit({ area: "docker", action: "start", fields: { container: target }, result: "error", level: "warn" }, auditActor(req));
      res.status(500).json({ message: "Failed to start container" });
    }
  });

  for (const action of ["restart", "stop"] as const) {
    app.post(`/api/pm2/processes/:name/${action}`, requireAuth, async (req, res) => {
      const name = String(req.params.name);
      const target = sanitizeLogValue(name, 80);
      try {
        await SystemService.pm2Action(action, name);
        audit({ area: "pm2", action, fields: { name: target }, result: "ok" }, auditActor(req));
        res.json({ message: action === "stop" ? "Process stopped successfully" : "Process restarted successfully" });
      } catch (error) {
        if (error instanceof Pm2ActionError) {
          audit({ area: "pm2", action, fields: { name: target }, result: String(error.status), level: "warn" }, auditActor(req));
          return res.status(error.status).json({ message: error.message });
        }
        console.error(`${action} PM2 process error:`, error);
        audit({ area: "pm2", action, fields: { name: target }, result: "error", level: "warn" }, auditActor(req));
        res.status(500).json({ message: `Failed to ${action} process` });
      }
    });
  }
}
