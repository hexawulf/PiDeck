import fs from "fs";
import os from "os";
import path from "path";
import { Router, type Request, type Response } from "express";
import type { PM2Process } from "@shared/schema";
import { getPM2Processes } from "../services/system/pm2";
import { unavailable } from "../services/unavailable";

export const pm2Router = Router();

/**
 * Is a pm2 daemon running for this user? Check $PM2_HOME/pm2.pid before
 * invoking the CLI so a systemd-only host never spawns a stray pm2 daemon.
 */
export function pm2DaemonRunning(
  env: NodeJS.ProcessEnv = process.env,
  read: (p: string) => string = (p) => fs.readFileSync(p, "utf8"),
  exists: (p: string) => boolean = fs.existsSync,
): boolean {
  const home = env.PM2_HOME || path.join(env.HOME || os.homedir(), ".pm2");
  try {
    const pid = read(path.join(home, "pm2.pid")).trim();
    return /^\d+$/.test(pid) && exists(`/proc/${pid}`);
  } catch {
    return false;
  }
}

export function createPm2Handler(deps: {
  running?: () => boolean;
  list?: () => Promise<PM2Process[] | null>;
} = {}) {
  const running = deps.running ?? (() => pm2DaemonRunning());
  const list = deps.list ?? (() => getPM2Processes());
  return async (_req: Request, res: Response) => {
    if (!running()) {
      return res.json(unavailable("not-installed", "pm2 isn't running on this host."));
    }
    const processes = await list();
    if (processes === null) {
      return res.json(unavailable("not-installed", "pm2 isn't running on this host."));
    }
    return res.json(processes);
  };
}

pm2Router.get("/pm2/processes", createPm2Handler());

export default pm2Router;
