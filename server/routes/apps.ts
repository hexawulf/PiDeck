import type { Express, RequestHandler } from "express";
import { Pm2ActionError, SystemService } from "../services/system";
import { sanitizeLogValue } from "../services/log-sanitize";
import { auditActor } from "./auth";

export function registerAppActionRoutes(app: Express, requireAuth: RequestHandler) {
  app.post("/api/docker/containers/:id/restart", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const target = sanitizeLogValue(id, 80);
    try {
      await SystemService.restartDockerContainer(id);
      console.log(`[audit] docker action=restart container=${target} result=ok ${auditActor(req)}`);
      res.json({ message: "Container restarted successfully" });
    } catch (error) {
      console.error("Restart container error:", error);
      console.warn(`[audit] docker action=restart container=${target} result=error ${auditActor(req)}`);
      res.status(500).json({ message: "Failed to restart container" });
    }
  });

  app.post("/api/docker/containers/:id/stop", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const target = sanitizeLogValue(id, 80);
    try {
      await SystemService.stopDockerContainer(id);
      console.log(`[audit] docker action=stop container=${target} result=ok ${auditActor(req)}`);
      res.json({ message: "Container stopped successfully" });
    } catch (error) {
      console.error("Stop container error:", error);
      console.warn(`[audit] docker action=stop container=${target} result=error ${auditActor(req)}`);
      res.status(500).json({ message: "Failed to stop container" });
    }
  });

  app.post("/api/docker/containers/:id/start", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const target = sanitizeLogValue(id, 80);
    try {
      await SystemService.startDockerContainer(id);
      console.log(`[audit] docker action=start container=${target} result=ok ${auditActor(req)}`);
      res.json({ message: "Container started successfully" });
    } catch (error) {
      console.error("Start container error:", error);
      console.warn(`[audit] docker action=start container=${target} result=error ${auditActor(req)}`);
      res.status(500).json({ message: "Failed to start container" });
    }
  });

  for (const action of ["restart", "stop"] as const) {
    app.post(`/api/pm2/processes/:name/${action}`, requireAuth, async (req, res) => {
      const name = String(req.params.name);
      const target = sanitizeLogValue(name, 80);
      try {
        await SystemService.pm2Action(action, name);
        console.log(`[audit] pm2 action=${action} name=${target} result=ok ${auditActor(req)}`);
        res.json({ message: action === "stop" ? "Process stopped successfully" : "Process restarted successfully" });
      } catch (error) {
        if (error instanceof Pm2ActionError) {
          console.warn(`[audit] pm2 action=${action} name=${target} result=${error.status} ${auditActor(req)}`);
          return res.status(error.status).json({ message: error.message });
        }
        console.error(`${action} PM2 process error:`, error);
        console.warn(`[audit] pm2 action=${action} name=${target} result=error ${auditActor(req)}`);
        res.status(500).json({ message: `Failed to ${action} process` });
      }
    });
  }
}
