import type { Express, RequestHandler } from "express";
import { SystemService } from "../services/system";
import { CronRunConflictError, readCrontab, runCronEntry } from "../services/cron";
import { sanitizeLogValue } from "../services/log-sanitize";
import { auditActor } from "./auth";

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
        console.warn(`[audit] cron action=run command="${cmdLabel}" result=rejected ${auditActor(req)}`);
        return res.status(403).json({ message: "Invalid or not allowed cron command." });
      }
      const result = await runCronEntry(entry);
      if (result.state === "running") {
        console.log(`[audit] cron action=run command="${cmdLabel}" result=running ${auditActor(req)}`);
        return res.status(202).json({ message: "Cron job started; it is still running", ...result });
      }
      console.log(`[audit] cron action=run command="${cmdLabel}" result=exit:${result.exitCode ?? "killed"} ${auditActor(req)}`);
      if (result.exitCode === 0) return res.json({ message: "Cron job executed successfully", ...result });
      res.status(500).json({ message: `Cron job failed (exit code ${result.exitCode ?? "none: killed"})`, ...result });
    } catch (error) {
      if (error instanceof CronRunConflictError) {
        console.warn(`[audit] cron action=run result=conflict ${auditActor(req)}`);
        return res.status(error.status).json({ message: error.message });
      }
      console.error("Run cron job error:", error);
      console.warn(`[audit] cron action=run result=error ${auditActor(req)}`);
      res.status(500).json({ message: "Failed to execute cron job" });
    }
  });
}
