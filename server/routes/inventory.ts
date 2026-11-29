import type { Express, RequestHandler } from "express";
import { changedInventoryFields, pgInventoryStore, type InventoryStore } from "../services/fleet-inventory";

export function registerInventoryRoutes(app: Express, requireAuth: RequestHandler, store: InventoryStore = pgInventoryStore) {
  app.get("/api/inventory", requireAuth, async (_req, res) => {
    try {
      const latest = await store.latestByHost();
      const hosts = [...latest.entries()].map(([hostId, snapshots]) => {
        const current = snapshots[0] ?? null;
        const previous = snapshots[1] ?? null;
        return {
          hostId,
          current,
          previousAt: previous?.capturedAt.toISOString() ?? null,
          changedFields: current ? changedInventoryFields(previous, current) : [],
        };
      }).sort((a, b) => a.hostId.localeCompare(b.hostId));
      res.json({ retentionDays: 30, hosts });
    } catch (error) {
      console.error("[inventory] read failed", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message: "Failed to read fleet inventory" });
    }
  });
}
