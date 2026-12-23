// scripts/verify-release.sh: which tags may become a release (CICD-001, CICD-011).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "../../scripts/verify-release.sh");
let dir = "";
let onMain = "";
let offMain = "";
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-verify-"));
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "package.json"), '{"version":"4.1.0"}');
  git("add", "package.json");
  git("commit", "-qm", "4.1.0");
  onMain = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", onMain);
  git("commit", "-q", "--allow-empty", "-m", "side");
  offMain = git("rev-parse", "HEAD");
  for (const tag of ["v4.0.4", "v4.1.0", "v5.0.0-rc.1"]) git("tag", tag);
  fs.mkdirSync(path.join(dir, "bin"));
  fs.writeFileSync(path.join(dir, "bin", "gh"), `#!/bin/sh\ncat "${dir}/runs.json"\n`, { mode: 0o755 });
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Run = { name: string; status?: string; conclusion?: string | null; started_at?: string; app?: { slug: string } };
const passed = ["check-and-test", "e2e", "docker"].map((name): Run => ({ name }));
function verify(tag: string, sha: string, runs: Run[]) {
  const full = runs.map((r) => ({ status: "completed", conclusion: "success", started_at: "2026-12-23T00:00:00Z", app: { slug: "github-actions" }, ...r }));
  fs.writeFileSync(path.join(dir, "runs.json"), JSON.stringify({ check_runs: full }));
  const output = path.join(dir, "output");
  fs.rmSync(output, { force: true });
  const r = spawnSync("bash", [SCRIPT], {
    cwd: dir, encoding: "utf8",
    env: { PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, GITHUB_SHA: sha, RELEASE_TAG: tag, GITHUB_REPOSITORY: "o/r", GITHUB_OUTPUT: output, VERIFY_WAIT_SECONDS: "0", VERIFY_TRIES: "2" },
  });
  return { ok: r.status === 0, text: r.stdout + r.stderr, output: fs.existsSync(output) ? fs.readFileSync(output, "utf8").trim() : "" };
}

describe("verify-release.sh", () => {
  it("accepts a tag on main with its version and green checks; a pre-release does not count as newer", () => {
    expect(verify("v4.1.0", onMain, passed)).toMatchObject({ ok: true, output: "newest=true" });
  });
  it("an older line is not the newest version", () => {
    git("tag", "v4.2.0");
    expect(verify("v4.1.0", onMain, passed)).toMatchObject({ ok: true, output: "newest=false" });
    git("tag", "-d", "v4.2.0");
  });
  it.each<[string, string, () => string, Run[], RegExp]>([
    ["a commit outside main", "v4.1.0", () => offMain, passed, /not on main/],
    ["another version", "v4.0.4", () => onMain, passed, /does not match version 4\.1\.0/],
    ["an odd tag", "v4.1.0;id", () => onMain, passed, /not vX\.Y\.Z/],
    ["a failed check", "v4.1.0", () => onMain, [...passed.slice(1), { name: "check-and-test", conclusion: "failure" }], /check-and-test did not pass/],
    ["a rerun that failed", "v4.1.0", () => onMain, [...passed, { name: "e2e", conclusion: "failure", started_at: "2026-12-23T01:00:00Z" }], /e2e did not pass/],
    ["a missing check", "v4.1.0", () => onMain, passed.slice(1), /still missing.*check-and-test/],
    ["a check that is running", "v4.1.0", () => onMain, [...passed.slice(1), { name: "check-and-test", status: "in_progress", conclusion: null }], /still missing/],
    ["a check another app reported", "v4.1.0", () => onMain, [...passed.slice(1), { name: "check-and-test", app: { slug: "other" } }], /still missing/],
  ])("refuses %s", (_name, tag, sha, runs, reason) => {
    const r = verify(tag, sha(), runs);
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(reason);
  });
});
