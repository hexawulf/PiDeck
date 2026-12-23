import type { Express, RequestHandler } from "express";
import { alertPolicySchema, quietWindowCreateSchema } from "@shared/schema";
import type { HostHub } from "../hosts";
import { audit } from "../services/audit";
import { auditActor } from "../middleware/audit-actor";
import { activeQuietWindows, createQuietWindow, deleteQuietWindow, getAlertPolicy, saveAlertPolicy } from "../services/alert-policies";

export function registerAlertPolicyRoutes(app: Express, requireAuth: RequestHandler, hostHub: Pick<HostHub, "has">, now: () => number = Date.now, onQuietEnd: () => Promise<unknown> = async () => {}) {
  app.get("/api/alert-policies", requireAuth, async (_req, res) => {
    try { res.json(await getAlertPolicy()); }
    catch (error) { console.error("[alert-policies] read failed", error instanceof Error ? error.message : "unknown"); res.status(500).json({ message: "Failed to read alert policies" }); }
  });

  app.put("/api/alert-policies", requireAuth, async (req, res) => {
    const parsed = alertPolicySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid alert policy", errors: parsed.error.issues });
    try {
      const saved = await saveAlertPolicy(parsed.data);
      audit({ area: "alert-policy", action: "update", fields: parsed.data, result: "ok" }, auditActor(req));
      res.json(saved);
    }
    catch (error) { console.error("[alert-policies] update failed", error instanceof Error ? error.message : "unknown"); res.status(500).json({ message: "Failed to update alert policies" }); }
  });

  app.get("/api/quiet-windows", requireAuth, async (_req, res) => {
    try { res.json(await activeQuietWindows(new Date(now()))); }
    catch (error) { console.error("[quiet-windows] read failed", error instanceof Error ? error.message : "unknown"); res.status(500).json({ message: "Failed to read quiet windows" }); }
  });

  app.post("/api/quiet-windows", requireAuth, async (req, res) => {
    const parsed = quietWindowCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid quiet window", errors: parsed.error.issues });
    const { hostId, durationMinutes } = parsed.data;
    if (hostId !== undefined && hostId !== "local" && !hostHub.has(hostId)) return res.status(404).json({ message: "No such host" });
    try {
      const created = await createQuietWindow({ hostId, durationMinutes }, new Date(now()));
      audit({ area: "quiet-window", action: "create", fields: { host: hostId ?? "all", minutes: durationMinutes }, result: "ok" }, auditActor(req));
      res.status(201).json(created);
    }
    catch (error) {
      const message = error instanceof Error && error.message === "Too many active quiet windows" ? error.message : "Failed to create quiet window";
      if (message === "Too many active quiet windows") return res.status(429).json({ message });
      console.error("[quiet-windows] create failed", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message });
    }
  });

  app.delete("/api/quiet-windows/:id", requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!/^\d{1,10}$/.test(String(req.params.id)) || id < 1 || id > 2_147_483_647) return res.status(400).json({ message: "Invalid quiet window id" });
    try {
      if (!(await deleteQuietWindow(id))) return res.status(404).json({ message: "Quiet window not found" });
      audit({ area: "quiet-window", action: "end", fields: { id }, result: "ok" }, auditActor(req));
      res.json({ ok: true });
      // Alerts it held back go out now, not with the next sample.
      void onQuietEnd().catch((err: unknown) => console.warn("[quiet-windows] held back alerts not sent:", err instanceof Error ? err.message : "unknown"));
    } catch (error) {
      console.error("[quiet-windows] delete failed", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to end quiet window" });
    }
  });
}
