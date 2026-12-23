import type { NextFunction, Request, Response } from "express";
import { sanitizeLogValue } from "../services/log-sanitize";
import { createLogBudget, type LogBudget } from "./logBudget";
import { clientKey, limitKey } from "./rateLimitLogin";

/**
 * Global Express error handler (LOGGING-002).
 * Never exposes raw error messages on 5xx responses (DB errors, stack paths,
 * middleware internals); only explicit 4xx errors may return their message.
 *
 * 4xx errors come from the client, often before sign-in: they get one short
 * line within a budget. The error object itself is never printed for them,
 * because body-parser puts the raw request body (a password, say) on it.
 */
export function createErrorHandler(
  logError: (err: unknown) => void = (err) => console.error(err),
  allowLine: LogBudget = createLogBudget(),
) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const httpErr = err as { status?: number; statusCode?: number; message?: string } | null;
    const rawStatus = httpErr?.status ?? httpErr?.statusCode;
    const status = typeof rawStatus === "number" && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
    const message = status >= 500 ? "Internal Server Error" : (httpErr?.message || "Bad Request");
    if (req.path.startsWith("/api")) {
      res.status(status).json({ message });
    } else {
      res.status(status).send(status >= 500 ? "Internal error" : message);
    }
    if (status >= 500) return logError(err);
    const ip = clientKey(req);
    if (!allowLine(limitKey(ip))) return;
    const type = (httpErr as { type?: unknown } | null)?.type;
    logError(`[http] ${status} ${sanitizeLogValue(req.method, 10)} ${sanitizeLogValue(req.path, 80)} type=${sanitizeLogValue(typeof type === "string" ? type : "-", 40)} ip=${sanitizeLogValue(ip, 64)}`);
  };
}
