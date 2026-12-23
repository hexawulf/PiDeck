// GET /api/alerts/history (one page) and /api/alerts/history.csv (all of it).
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { IRouter, Request, RequestHandler, Response } from "express";
import { ALERT_CSV_HEADER, alertCsvLine, type AlertHistoryItem } from "@shared/alert-csv";
import { CSV_BOM } from "@shared/csv";
import { z } from "@shared/zod";
import { pgAlertHistory, type AlertFilter, type AlertHistory } from "../services/alert-history";
import type { Alert } from "../services/alerts";
import { decodePoint, encodePoint, exportRows, type PagePoint } from "../services/keyset";
import type { HostHub } from "../hosts";

const MAX_EXPORT_ROWS = 100_000;
const filterShape = {
  host: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).optional(),
  type: z.enum(["temperature", "disk", "offline", "service"]).optional(),
  severity: z.enum(["warning", "critical"]).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
};
const csvQuery = z.object(filterShape).strict();
const pageQuery = z.object({
  ...filterShape,
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

const toFilter = (q: z.infer<typeof csvQuery>): AlertFilter => ({
  host: q.host, type: q.type, severity: q.severity,
  from: q.from === undefined ? undefined : new Date(q.from), to: q.to === undefined ? undefined : new Date(q.to),
});

/** Send rows as a file while they are read; an error after the first byte breaks the connection instead of ending a short file. */
async function sendExport(res: Response, { type, name, head, rows }: { type: string; name: string; head: string; rows: AsyncGenerator<string> }): Promise<void> {
  const first = await rows.next(); // a database error still gets a proper answer
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.write(head);
  if (!first.done) res.write(first.value);
  await pipeline(Readable.from(rows, { objectMode: true, highWaterMark: 1 }), res);
}

export function registerAlertHistoryRoutes(
  app: Pick<IRouter, "get">,
  requireAuth: RequestHandler,
  hostHub: Pick<HostHub, "label">,
  { history = pgAlertHistory, now = Date.now }: { history?: AlertHistory; now?: () => number } = {},
) {
  const view = (a: Alert): AlertHistoryItem => ({
    id: a.id, hostId: a.hostId, hostLabel: hostHub.label(a.hostId), type: a.type, severity: a.severity, message: a.message,
    startedAt: a.startedAt.toISOString(), resolvedAt: a.resolvedAt?.toISOString() ?? null, notification: a.notification ?? null,
  });
  const failed = (res: Response, error: unknown) => {
    console.error("[alerts] history failed:", error instanceof Error ? error.message : "unknown");
    if (res.headersSent) return void res.destroy();
    res.status(500).json({ message: "Failed to read the alert history" });
  };

  app.get("/api/alerts/history", requireAuth, async (req: Request, res: Response) => {
    const q = pageQuery.safeParse(req.query);
    const before: PagePoint | null | undefined = q.data?.before === undefined ? undefined : decodePoint(q.data.before);
    if (!q.success || before === null) return res.status(400).json({ message: "Invalid filter", errors: q.error?.issues ?? [] });
    const filter = toFilter(q.data);
    try {
      const first = before === undefined;
      const [rows, total, hosts] = await Promise.all([
        history.page(filter, before ?? null, q.data.limit + 1), // one more tells whether there is a next page
        first ? history.count(filter) : null,
        first ? history.hosts() : null,
      ]);
      const items = rows.slice(0, q.data.limit);
      const last = items.at(-1);
      res.json({
        items: items.map(view),
        next: rows.length > items.length && last ? encodePoint({ at: last.startedAt, id: last.id }) : null,
        // Only with the first page: how many there are in all, and the hosts to choose from.
        total,
        hosts: hosts?.map((id) => ({ id, label: hostHub.label(id) })) ?? null,
      });
    } catch (error) {
      failed(res, error);
    }
  });

  app.get("/api/alerts/history.csv", requireAuth, async (req: Request, res: Response) => {
    const q = csvQuery.safeParse(req.query);
    if (!q.success) return res.status(400).json({ message: "Invalid filter", errors: q.error.issues });
    const filter = toFilter(q.data);
    try {
      await sendExport(res, {
        type: "text/csv; charset=utf-8",
        name: `pideck-alerts-${new Date(now()).toISOString().slice(0, 10)}.csv`,
        head: CSV_BOM + ALERT_CSV_HEADER,
        rows: exportRows((before, limit) => history.page(filter, before, limit), (a) => a.startedAt, (a) => alertCsvLine(view(a)), MAX_EXPORT_ROWS),
      });
    } catch (error) {
      if (!res.destroyed) failed(res, error);
    }
  });
}
