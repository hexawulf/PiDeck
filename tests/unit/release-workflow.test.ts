import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const RELEASE = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
const CI = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const MUTATION = fs.readFileSync(path.join(ROOT, ".github/workflows/mutation.yml"), "utf8");
const HISTORY = fs.readFileSync(path.join(ROOT, ".github/workflows/secret-history.yml"), "utf8");
const DOCKERFILE = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  engines?: { node?: string };
  devDependencies: Record<string, string>;
};
const NVMRC = fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf8");

describe("release and CI container supply-chain contract", () => {
  it("gates Docker Hub push behind a multi-arch Trivy scan job in the release environment", () => {
    const scanIdx = RELEASE.indexOf("docker-scan:");
    const publishIdx = RELEASE.indexOf("docker-publish:");
    expect(scanIdx).toBeGreaterThan(-1);
    expect(publishIdx).toBeGreaterThan(scanIdx);

    const publishSection = RELEASE.slice(publishIdx);
    expect(publishSection).toMatch(/needs:\s*\[verify,\s*build,\s*docker-scan\]/);
    expect(publishSection).toMatch(/environment:\s*release/);
    expect(publishSection).toMatch(/startsWith\(github\.ref,\s*'refs\/tags\/v'\)/);
    expect(publishSection).toMatch(/id-token:\s*write/);
    expect(publishSection).toMatch(/attestations:\s*write/);
    expect(publishSection).toMatch(/actions\/attest-build-provenance@[0-9a-f]{40}/);
    expect(publishSection).toMatch(/push-to-registry:\s*true/);
    expect(publishSection).toMatch(/sbom:\s*true/);
    expect(publishSection).toMatch(/APT_REFRESH=\$\{\{\s*github\.run_id\s*\}\}/);
  });

  const releaseJob = (name: string) => new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, "m").exec(RELEASE)![1];

  it("releases only a verified tag, and publishes the GitHub release last (CICD-001, CICD-003)", () => {
    expect(releaseJob("verify")).toContain("bash scripts/verify-release.sh");
    expect(releaseJob("verify")).toContain("fetch-depth: 0");
    for (const name of ["build", "docker-scan", "docker-publish", "release"]) expect(releaseJob(name), name).toMatch(/needs: \[verify/);
    expect(releaseJob("release")).toMatch(/needs: \[verify, build, docker-publish\]/);
    expect(releaseJob("release")).toMatch(/release create .*--draft[\s\S]*--draft=false/);
  });

  it("the job that runs the build dependencies can write nothing, and the one that can runs none (CICD-004)", () => {
    expect(releaseJob("build")).toMatch(/permissions:\n\s+contents: read\n\s+steps:/);
    expect(releaseJob("build")).toContain("npm ci");
    expect(releaseJob("release")).toContain("contents: write");
    expect(releaseJob("release")).not.toMatch(/npm |checkout@/);
  });

  it("scans the digest it pushed before any tag points to it (CICD-002)", () => {
    const job = releaseJob("docker-publish");
    const at = (text: string) => { const i = job.indexOf(text); expect(i, text).toBeGreaterThan(-1); return i; };
    expect(job).toContain("push-by-digest=true");
    expect(job).not.toMatch(/^\s+tags: \$\{\{ steps\.meta/m);
    expect(at("push-by-digest=true")).toBeLessThan(at("--exit-code 1"));
    expect(at("--exit-code 1")).toBeLessThan(at("attest-build-provenance@"));
    expect(at("attest-build-provenance@")).toBeLessThan(at("imagetools create"));
    expect(job).toContain("latest=${{ needs.verify.outputs.newest }}"); // CICD-011
  });

  it("scans BOTH amd64 and arm64 archives with Trivy before push", () => {
    const scanSection = RELEASE.slice(RELEASE.indexOf("docker-scan:"), RELEASE.indexOf("docker-publish:"));
    expect(scanSection).toContain("platforms: linux/amd64");
    expect(scanSection).toContain("platforms: linux/arm64");
    expect(scanSection).toContain("for arch in amd64 arm64");
    expect(scanSection).toContain("--severity CRITICAL,HIGH --ignore-unfixed");
    expect(scanSection).toContain("APT_REFRESH=${{ github.run_id }}");
  });

  it("pins every GitHub Action to a 40-char commit SHA with persist-credentials: false on checkout", () => {
    for (const [name, content] of [["ci.yml", CI], ["release.yml", RELEASE], ["mutation.yml", MUTATION], ["secret-history.yml", HISTORY]] as const) {
      const uses = [...content.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
      expect(uses.length, `${name} should declare actions`).toBeGreaterThan(0);
      for (const ref of uses) {
        expect(ref, `${name}: ${ref} must be SHA-pinned`).toMatch(/@[0-9a-f]{40}$/);
      }
      const checkouts = [...content.matchAll(/actions\/checkout@[0-9a-f]{40}/g)].length;
      const noPersist = [...content.matchAll(/persist-credentials:\s*false/g)].length;
      expect(noPersist, `${name}: every checkout must set persist-credentials: false`).toBe(checkouts);
    }
  });

  it("uses the Node 24 toolchain with a Node 22 compatibility floor for existing agents", () => {
    expect(NVMRC.trim()).toBe("24");
    expect(PACKAGE.engines?.node).toBe(">=22 <25");
    expect(PACKAGE.devDependencies["@types/node"]).toMatch(/^\^24\./);
    // check-and-test, e2e-shard (one job, matrix), e2e (report merge + gate),
    // perf-lab (report-only lab metrics) and visual (4.0 screenshot gate)
    expect(CI.match(/node-version:\s*24/g)).toHaveLength(5);
    expect(RELEASE).toMatch(/node-version:\s*24/);
    expect(MUTATION).toMatch(/node-version:\s*24/);
  });

  it("keeps the required check names check-and-test, e2e and docker, with e2e gating every shard", () => {
    // The main ruleset requires these exact contexts; a matrix job reports as "name (value)".
    const job = (name: string) => new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, "m").exec(CI)?.[1];
    for (const name of ["check-and-test", "e2e", "docker"]) {
      expect(job(name), `ci.yml needs a ${name} job`).toBeDefined();
      expect(job(name), `${name} must not be a matrix`).not.toMatch(/^\s+matrix:/m);
    }
    const gate = job("e2e")!;
    expect(gate).toMatch(/needs: \[e2e-shard\]/);
    expect(gate).toMatch(/if: \$\{\{ always\(\) \}\}/);
    expect(gate).toContain("needs.e2e-shard.result");
    expect(gate).toContain('test "$SHARD_RESULT" = success');
  });

  it("gates 4.0 visual screenshots in a dedicated `visual` job with the pinned Playwright image", () => {
    const job = (name: string) => new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, "m").exec(CI)?.[1];
    const visual = job("visual");
    expect(visual, "ci.yml needs a visual job").toBeDefined();
    expect(visual).not.toMatch(/^\s+matrix:/m);
    // same pinned browser image as the local run, SHA-pinned actions, no token persistence
    expect(visual).toContain("mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe");
    expect(visual).toContain("node scripts/visual/run-check.mjs");
    expect(visual).toContain("persist-credentials: false");
    expect(visual).toMatch(/permissions:\s*\n\s*contents: read/);
    // the run-check script itself proves the planted shift fails
    const runCheck = fs.readFileSync(path.join(ROOT, "scripts/visual/run-check.mjs"), "utf8");
    expect(runCheck).toContain('"--plant", "2"');
    expect(runCheck).toContain("VISUAL CHECK PASSED");
  });

  it("runs StrykerJS mutation testing weekly with a score floor and a report artifact", () => {
    expect(MUTATION).toMatch(/schedule:\s*\n\s*- cron:/);
    expect(MUTATION).toMatch(/workflow_dispatch:/);
    expect(MUTATION).toMatch(/npx stryker run/);
    const cfg = fs.readFileSync(path.join(ROOT, "stryker.config.mjs"), "utf8");
    expect(cfg).toMatch(/server\/middleware\/sameOrigin\.ts/);
    expect(cfg).toMatch(/server\/agent-api\.ts/);
    expect(cfg).toMatch(/server\/services\/notifications\/egress\.ts/);
    expect(cfg).toMatch(/server\/services\/agent-logs\/redact\.ts/);
    expect(cfg).toMatch(/break:\s*[0-9]+/);
  });

  it("hardens Dockerfile with digest-pinned Node 24, UID 10001, tini, APT_REFRESH, and HEALTHCHECK", () => {
    expect(DOCKERFILE).toMatch(/node:24-bookworm-slim@sha256:[0-9a-f]{64}/);
    expect(DOCKERFILE).toMatch(/ARG APT_REFRESH=/);
    expect(DOCKERFILE).toMatch(/USER 10001:10001/);
    expect(DOCKERFILE).toContain("/usr/bin/tini");
    expect(DOCKERFILE).toContain("HEALTHCHECK");
    expect(DOCKERFILE).toContain("npm ci --omit=dev");
  });
});
