import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { createPm2Handler } from "../../server/routes/pm2";
import { getPM2Processes } from "../../server/services/system/pm2";

function makeRes() {
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  const res = {
    body: undefined as unknown,
    json(payload: unknown) {
      this.body = payload;
      resolveDone();
      return this;
    },
    done,
  };
  return res;
}

describe("pm2 CLI process listing", () => {
  it("uses fixed jlist argv and preserves the route's process formatting", async () => {
    const run = vi.fn(async () => ({
      stdout: JSON.stringify([{
        pid: 42,
        name: "hub",
        pm2_env: { status: "online", pm_uptime: 2_740_000 },
        monit: { cpu: 2.5, memory: 12_940_000 },
      }]),
    }));
    const processes = await getPM2Processes({ run, now: () => 10_000_000 });
    expect(run).toHaveBeenCalledWith(["jlist"]);
    expect(processes).toEqual([{ id: 42, name: "hub", status: "online", cpu: "2.5%", memory: "12.3MB", uptime: "2h 1m" }]);
  });

  it("returns null when the pm2 CLI is not installed", async () => {
    const run = vi.fn(async () => { throw Object.assign(new Error("not found"), { code: 127 }); });
    await expect(getPM2Processes({ run })).resolves.toBeNull();
  });

  it("answers the standard unavailable shape when pm2 is not installed", async () => {
    const handler = createPm2Handler({ running: () => true, list: async () => null });
    const res = makeRes();
    await handler({} as Request, res as unknown as Response);
    await res.done;
    expect(res.body).toEqual({ available: false, reason: "not-installed", message: "pm2 isn't running on this host." });
  });
});
