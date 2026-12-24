import type { NextFunction, Request, Response } from "express";
import type { AuditActor } from "../services/audit";
import { clientKey } from "./rateLimitLogin";

const addresses = new WeakMap<object, string>();

/** Runs before anything that waits: once the browser has hung up, a request has no address any more. */
export function rememberAddress(req: Request, _res: Response, next: NextFunction): void {
  addresses.set(req, clientKey(req));
  next();
}

/** Who asked: the signed-in user and the address. */
export function auditActor(req: Pick<Request, "session" | "headers" | "ip">): AuditActor {
  const s = req.session as { userId?: number; email?: string } | undefined;
  return { user: s?.userId, email: s?.email, ip: addresses.get(req) ?? clientKey(req) };
}
