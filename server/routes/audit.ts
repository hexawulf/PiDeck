// GET /api/audit (one page), /api/audit.csv and /api/audit.ndjson (all of it).
// Read-only on purpose: no route changes or deletes an entry.
import type { IRouter, Request, RequestHandler, Response } from "express";
import { AUDIT_AREAS, AUDIT_CSV_HEADER, auditCsvLine, auditJsonLine, type AuditItem } from "@shared/audit";
import { CSV_BOM } from "@shared/csv";
import type { AuditEventRow } from "@shared/schema";
import { z } from "@shared/zod";
import { pgAuditStore, type AuditFilter, type AuditStore } from "../services/audit-store";
import { sendExport } from "../services/export";
import { errorText } from "../services/log-sanitize";
import { decodePoint, encodePoint, exportRows, queryTime } from "../services/keyset";

const MAX_EXPORT_ROWS = 500_000;
const filterShape = {
  area: z.enum(AUDIT_AREAS).optional(),
  result: z.enum(["ok", "failed"]).optional(),
  // eslint-disable-next-line no-control-regex -- Postgres text can't hold NUL
  q: z.string().min(1).max(100).regex(/^[^\u0000]*$/).optional(),
  from: queryTime.optional(),
  to: queryTime.optional(),
};
const exportQuery = z.object(filterShape).strict();
const pageQuery = z.object({ ...filterShape, before: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();
const toFilter = (q: z.infer<typeof exportQuery>): AuditFilter => ({
  area: q.area, result: q.result, q: q.q,
  from: q.from === undefined ? undefined : new Date(q.from), to: q.to === undefined ? undefined : new Date(q.to),
});
const view = (r: AuditEventRow): AuditItem => ({ ...r, at: r.at.toISOString() });

export function registerAuditRoutes(
  app: Pick<IRouter, "get">,
  requireAuth: RequestHandler,
  { store = pgAuditStore, now = Date.now }: { store?: Pick<AuditStore, "page" | "count">; now?: () => number } = {},
) {
  const failed = (res: Response, error: unknown) => {
    if (res.destroyed) return;
    console.error("[audit-log] read failed:", errorText(error));
    if (res.headersSent) return void res.destroy();
    res.status(500).json({ message: "Failed to read the audit log" });
  };

  app.get("/api/audit", requireAuth, async (req: Request, res: Response) => {
    const q = pageQuery.safeParse(req.query);
    const before = q.data?.before === undefined ? undefined : decodePoint(q.data.before);
    if (!q.success || before === null) return res.status(400).json({ message: "Invalid filter", errors: q.error?.issues ?? [] });
    const filter = toFilter(q.data);
    try {
      const [rows, total] = await Promise.all([store.page(filter, before ?? null, q.data.limit + 1), before === undefined ? store.count(filter) : null]);
      const items = rows.slice(0, q.data.limit);
      const last = items.at(-1);
      res.json({ items: items.map(view), next: rows.length > items.length && last ? encodePoint(last) : null, total });
    } catch (error) {
      failed(res, error);
    }
  });

  const exportAs = (ext: "csv" | "ndjson", type: string, head: string, line: (a: AuditItem) => string) =>
    async (req: Request, res: Response) => {
      const q = exportQuery.safeParse(req.query);
      if (!q.success) return res.status(400).json({ message: "Invalid filter", errors: q.error.issues });
      const filter = toFilter(q.data);
      try {
        await sendExport(res, {
          type, head,
          name: `pideck-audit-${new Date(now()).toISOString().slice(0, 10)}.${ext}`,
          rows: exportRows((before, limit) => store.page(filter, before, limit), (r) => r.at, (r) => line(view(r)), MAX_EXPORT_ROWS),
        });
      } catch (error) {
        failed(res, error);
      }
    };
  app.get("/api/audit.csv", requireAuth, exportAs("csv", "text/csv; charset=utf-8", CSV_BOM + AUDIT_CSV_HEADER, auditCsvLine));
  app.get("/api/audit.ndjson", requireAuth, exportAs("ndjson", "application/x-ndjson; charset=utf-8", "", auditJsonLine));
}
