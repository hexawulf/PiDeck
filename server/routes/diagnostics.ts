import type { Express, RequestHandler } from "express";
import { z } from "@shared/zod";
import { LOG_SOURCE_ID_RE } from "../agent-api";
import { audit } from "../services/audit";
import { auditActor } from "../middleware/audit-actor";
import type { HostHub } from "../hosts";
import type { AlertManager } from "../services/alerts";
import type { LastSample } from "../runtime";
import { createDiagnosticBundle, DIAGNOSTIC_MAX_BYTES, DIAGNOSTIC_MAX_HOURS, DIAGNOSTIC_MAX_LINES } from "../services/diagnostic-bundle";

const requestSchema = z.object({
  hostId: z.string().regex(/^(local|[a-z0-9-]{1,32})$/),
  includeLogs: z.boolean().default(false),
  lines: z.number().int().min(1).max(DIAGNOSTIC_MAX_LINES).default(DIAGNOSTIC_MAX_LINES),
  hours: z.number().int().min(1).max(DIAGNOSTIC_MAX_HOURS).default(DIAGNOSTIC_MAX_HOURS),
}).strict();

type Logs = { source: string; lines: string[]; truncated: boolean } | null;
async function remoteLogExcerpt(hostHub: Pick<HostHub, "proxy">, hostId: string, lines: number): Promise<Logs> {
  const listing = await hostHub.proxy(hostId, `/api/hosts/${hostId}/agent/logs`);
  if (listing.status !== 200 || !listing.body || typeof listing.body !== "object") return null;
  const sources = (listing.body as { sources?: unknown }).sources;
  if (!Array.isArray(sources)) return null;
  const source = sources.find((item) => item && typeof item === "object" &&
    typeof (item as { id?: unknown }).id === "string" && LOG_SOURCE_ID_RE.test((item as { id: string }).id) &&
    (item as { readable?: unknown }).readable === true);
  if (!source) return null;
  const sourceId = (source as { id: string }).id;
  const result = await hostHub.proxy(hostId, `/api/hosts/${hostId}/agent/logs/${sourceId}?lines=${lines}`);
  if (result.status !== 200 || !result.body || typeof result.body !== "object") return null;
  const body = result.body as { lines?: unknown; truncated?: unknown };
  if (!Array.isArray(body.lines) || body.lines.some((line) => typeof line !== "string")) return null;
  return { source: sourceId, lines: (body.lines as string[]).slice(-lines), truncated: body.truncated === true };
}

export function registerDiagnosticRoutes(
  app: Express,
  requireAuth: RequestHandler,
  runtime: { hostHub: Pick<HostHub, "has" | "snapshot" | "proxy">; alerts: Pick<AlertManager, "listRecent">; lastSample: Map<string, LastSample> },
  { now = Date.now, readLogs = remoteLogExcerpt }: { now?: () => number; readLogs?: typeof remoteLogExcerpt } = {},
) {
  app.post("/api/diagnostics/bundle", requireAuth, async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid diagnostic bundle request", errors: parsed.error.issues });
    const { hostId, includeLogs, lines, hours } = parsed.data;
    if (hostId !== "local" && !runtime.hostHub.has(hostId)) return res.status(404).json({ message: "No such host" });
    const host = runtime.hostHub.snapshot().find((item) => item.id === hostId);
    if (!host) return res.status(404).json({ message: "No such host" });
    const nowMs = now();
    try {
      const recent = await runtime.alerts.listRecent(new Date(nowMs - hours * 60 * 60_000));
      const alerts = recent.filter((alert) => alert.hostId === hostId).slice(-100);
      const rawLogs = includeLogs && hostId !== "local" ? await readLogs(runtime.hostHub, hostId, lines).catch(() => null) : null;
      const sample = runtime.lastSample.get(hostId) ?? null;
      const { text } = createDiagnosticBundle({ host, alerts, sample, generatedAt: new Date(nowMs), hours, logLines: rawLogs?.lines, logSource: rawLogs?.source, logsTruncated: rawLogs?.truncated });
      if (Buffer.byteLength(text, "utf8") > DIAGNOSTIC_MAX_BYTES) return res.status(413).json({ message: "Diagnostic bundle exceeds the byte limit" });
      audit({ area: "diagnostic-bundle", fields: { host: hostId, logs: includeLogs }, result: "ok" }, auditActor(req));
      res.setHeader("Content-Disposition", `attachment; filename="pideck-diagnostic-${hostId}.json"`);
      res.type("application/json").send(text);
    } catch (error) {
      const message = error instanceof Error && error.message === "Diagnostic bundle exceeds the byte limit" ? error.message : "Failed to create diagnostic bundle";
      if (message === "Diagnostic bundle exceeds the byte limit") return res.status(413).json({ message });
      console.error("[diagnostics] bundle failed", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ message });
    }
  });
}
