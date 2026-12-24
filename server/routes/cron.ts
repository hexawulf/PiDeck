import type { Express, RequestHandler } from "express";
import { SystemService } from "../services/system";
import { CronRunConflictError, programOf, readCrontab, runCronEntry } from "../services/cron";
import { sanitizeLogValue } from "../services/log-sanitize";
import { audit } from "../services/audit";
import { auditActor } from "../middleware/audit-actor";

export function registerCronRoutes(app: Express, requireAuth: RequestHandler) {
  app.get("/api/cron/jobs", requireAuth, async (_req, res) => {
    try {
      const jobs = await SystemService.getCronJobs();
      res.json(jobs);
    } catch (error) {
      console.error("Get cron jobs error:", error);
      res.status(500).json({ message: "Failed to get cron jobs" });
    }
  });

  app.post("/api/cron/run", requireAuth, async (req, res) => {
    try {
      const requestedCommand = req.body?.command;
      if (typeof requestedCommand !== "string" || !requestedCommand) {
        return res.status(400).json({ message: "Command is required" });
      }
      const cmdLabel = sanitizeLogValue(requestedCommand, 120);
      const entry = (await readCrontab()).find((job) => job.command === requestedCommand);
      if (!entry) {
        audit({ area: "cron", action: "run", fields: { command: `"${cmdLabel}"` }, target: "not in the crontab", result: "rejected", level: "warn" }, auditActor(req));
        return res.status(403).json({ message: "Invalid or not allowed cron command." });
      }
      const target = programOf(entry.command); // arguments can hold passwords and URLs
      const result = await runCronEntry(entry);
      if (result.state === "running") {
        audit({ area: "cron", action: "run", fields: { command: `"${cmdLabel}"` }, target, result: "running" }, auditActor(req));
        return res.status(202).json({ message: "Cron job started; it is still running", ...result });
      }
      audit({ area: "cron", action: "run", fields: { command: `"${cmdLabel}"` }, target, result: `exit:${result.exitCode ?? "killed"}` }, auditActor(req));
      if (result.exitCode === 0) return res.json({ message: "Cron job executed successfully", ...result });
      res.status(500).json({ message: `Cron job failed (exit code ${result.exitCode ?? "none: killed"})`, ...result });
    } catch (error) {
      if (error instanceof CronRunConflictError) {
        audit({ area: "cron", action: "run", result: "conflict", level: "warn" }, auditActor(req));
        return res.status(error.status).json({ message: error.message });
      }
      console.error("Run cron job error:", error);
      audit({ area: "cron", action: "run", result: "error", level: "warn" }, auditActor(req));
      res.status(500).json({ message: "Failed to execute cron job" });
    }
  });
}
