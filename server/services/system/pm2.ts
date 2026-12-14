import { execFile } from "child_process";
import { promisify } from "util";
import type { PM2Process } from "@shared/schema";
import { classifyCommandFailure } from "../unavailable";

const execFileAsync = promisify(execFile);

/** A refused pm2 action: 400 bad name, 404 unknown process, 409 PiDeck stopping itself. */
export class Pm2ActionError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) {
    super(message);
  }
}

const PM2_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
const PM2_RESERVED = new Set(["all"]);

/** This process's pm2 name (pm2 exports `name` and `pm_id` to its apps), if it runs under pm2. */
export const pm2SelfName = (env: NodeJS.ProcessEnv = process.env) =>
  env.pm_id !== undefined && env.name ? env.name : undefined;

function formatPm2Uptime(uptime: number | undefined, now: number): string {
  if (!uptime) return "0m";
  const elapsed = now - uptime;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return "0m";
  const seconds = Math.floor(elapsed / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export type Pm2ListDeps = {
  run?: (args: string[]) => Promise<{ stdout: string }>;
  now?: () => number;
};

/** null = pm2 isn't installed on this host (e.g. a systemd install). */
export async function getPM2Processes(deps: Pm2ListDeps = {}): Promise<PM2Process[] | null> {
  const run = deps.run ?? ((args: string[]) => execFileAsync("pm2", args, { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }));
  const now = deps.now ?? Date.now;
  try {
    const { stdout } = await run(["jlist"]);
    const processes = JSON.parse(stdout || "[]") as Array<{
      pid?: number;
      name?: string;
      pm2_env?: { status?: string; pm_uptime?: number };
      monit?: { cpu?: number; memory?: number };
    }>;

    return processes.map((proc) => ({
      id: proc.pid || 0,
      name: proc.name || "",
      status: proc.pm2_env?.status || "unknown",
      cpu: `${proc.monit?.cpu || 0}%`,
      memory: `${Math.round(((proc.monit?.memory || 0) / 1024 / 1024) * 10) / 10}MB`,
      uptime: formatPm2Uptime(proc.pm2_env?.pm_uptime, now()),
    }));
  } catch (error) {
    if (classifyCommandFailure(error as { code?: unknown; message?: string }) === "not-installed") return null;
    console.error("Error getting PM2 processes:", error);
    return [];
  }
}

export async function pm2Action(
  action: "restart" | "stop",
  name: string,
  deps: { list?: () => Promise<string[]>; run?: (args: string[]) => Promise<unknown>; self?: string | undefined } = {},
): Promise<void> {
  const list = deps.list ?? (async () => {
    const { stdout } = await execFileAsync("pm2", ["jlist"], { maxBuffer: 16 * 1024 * 1024 });
    return (JSON.parse(stdout || "[]") as { name?: unknown }[]).map((p) => String(p.name ?? "")).filter(Boolean);
  });
  const run = deps.run ?? ((args: string[]) => execFileAsync("pm2", args, { timeout: 30_000 }));
  const self = "self" in deps ? deps.self : pm2SelfName();
  if (!PM2_NAME_RE.test(name) || PM2_RESERVED.has(name.toLowerCase())) {
    throw new Pm2ActionError(400, "Invalid process name");
  }
  let names: string[];
  try {
    names = await list();
  } catch (error) {
    console.error("Error listing PM2 processes:", error);
    throw new Error("Failed to list processes", { cause: error });
  }
  if (!names.includes(name)) throw new Pm2ActionError(404, "No such pm2 process");
  if (action === "stop" && self && name === self) {
    throw new Pm2ActionError(409, "PiDeck can't stop itself (use pm2 on the host)");
  }
  try {
    await run([action, name]);
  } catch (error) {
    console.error(`Error running pm2 ${action}:`, error);
    throw new Error(`Failed to ${action} process`, { cause: error });
  }
}
