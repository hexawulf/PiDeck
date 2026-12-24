import type { Server } from "node:http";
import type { Request } from "express";
import type { AuditActor } from "../services/audit";
import { clientKey } from "./rateLimitLogin";

/**
 * Ask every connection for its address at once: Node keeps the answer, while a
 * socket that is first asked after the browser hung up has none any more. (One
 * that is reset before it is accepted never had one: "unknown".)
 */
export function keepPeerAddress(server: Pick<Server, "on">): void {
  server.on("connection", (socket) => void socket.remoteAddress);
}

/** Who asked: the signed-in user and the address. */
export function auditActor(req: Pick<Request, "session" | "headers" | "ip">): AuditActor {
  const s = req.session as { userId?: number; email?: string } | undefined;
  return { user: s?.userId, email: s?.email, ip: clientKey(req) };
}
