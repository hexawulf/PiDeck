// scripts/e2e-server.sh must never fall back to .env: dotenv does not override
// variables that are already set, but anything missing (DATABASE_URL,
// SESSION_SECRET) would come from a real install's .env. These checks run the
// script with --dry-run only, so nothing is built and no server starts.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../scripts/e2e-server.sh");

function dryRun(extraEnv: Record<string, string>) {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, ...extraEnv };
  return spawnSync("bash", [SCRIPT, "--dry-run"], { env, encoding: "utf8", timeout: 10_000 });
}

describe("scripts/e2e-server.sh", () => {
  it("refuses to run without PIDECK_TEST_PG_URL instead of using .env", () => {
    const r = dryRun({});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("PIDECK_TEST_PG_URL");
    expect(r.stdout).not.toContain("would serve");
  });

  it("plans a scratch database and a test-only session secret when PIDECK_TEST_PG_URL is set", () => {
    const r = dryRun({ PIDECK_TEST_PG_URL: "postgres://postgres:ci@127.0.0.1:5432/postgres" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("would recreate scratch database pideck_e2e");
    expect(r.stdout).toContain("would serve");
  });
});
