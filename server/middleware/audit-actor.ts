import type { Request } from "express";
import type { AuditActor } from "../services/audit";
import { clientKey } from "./rateLimitLogin";

/** Who asked: the signed-in user and the address. */
export function auditActor(req: Pick<Request, "session" | "headers" | "ip">): AuditActor {
  const s = req.session as { userId?: number; email?: string } | undefined;
  return { user: s?.userId, email: s?.email, ip: clientKey(req) };
}
