import type { Express, RequestHandler } from "express";
import type { HostHub } from "../hosts";
import { createRemoteLogAudit } from "../agent-api";
import { auditActor } from "../middleware/audit-actor";
import { audit } from "../services/audit";
import type { AuthSession } from "./auth";

export function registerHostProxyRoutes(app: Express, requireAuth: RequestHandler, hostHub: HostHub) {
  app.get("/api/hosts", requireAuth, async (_req, res) => {
    res.json(await hostHub.list());
  });

  const auditRemoteLogRead = createRemoteLogAudit();
  app.get<{ id: string; rest?: string[] }>("/api/hosts/:id/{*rest}", requireAuth, async (req, res) => {
    const { status, body, logSource } = await hostHub.proxy(req.params.id, req.originalUrl);
    const line = logSource
      ? auditRemoteLogRead({
          host: req.params.id,
          source: logSource,
          user: (req.session as AuthSession | undefined)?.userId,
          ip: req.ip,
          status,
        })
      : null;
    // One row per line: an open log that polls is one read (createRemoteLogAudit).
    if (line) audit({ area: "remote-log", action: "read", line, target: `${req.params.id} ${logSource ?? ""}`, result: status === 200 ? "ok" : String(status) }, auditActor(req));
    res.status(status).json(body);
  });

  app.all("/api/hosts/{*rest}", requireAuth, (req, res) =>
    req.method === "GET"
      ? res.status(404).json({ message: "Not found" })
      : res.status(405).json({ message: "Remote hosts are read-only" }),
  );
}
