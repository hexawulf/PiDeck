import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const RELEASE = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
const CI = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const DOCKERFILE = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");

describe("release and CI container supply-chain contract", () => {
  it("gates Docker Hub push behind a multi-arch Trivy scan job in the release environment", () => {
    const scanIdx = RELEASE.indexOf("docker-scan:");
    const publishIdx = RELEASE.indexOf("docker-publish:");
    expect(scanIdx).toBeGreaterThan(-1);
    expect(publishIdx).toBeGreaterThan(scanIdx);

    const publishSection = RELEASE.slice(publishIdx);
    expect(publishSection).toMatch(/needs:\s*\[release,\s*docker-scan\]/);
    expect(publishSection).toMatch(/environment:\s*release/);
    expect(publishSection).toMatch(/startsWith\(github\.ref,\s*'refs\/tags\/v'\)/);
    expect(publishSection).toMatch(/id-token:\s*write/);
    expect(publishSection).toMatch(/attestations:\s*write/);
    expect(publishSection).toMatch(/actions\/attest-build-provenance@[0-9a-f]{40}/);
    expect(publishSection).toMatch(/push-to-registry:\s*true/);
    expect(publishSection).toMatch(/sbom:\s*true/);
    expect(publishSection).toMatch(/APT_REFRESH=\$\{\{\s*github\.run_id\s*\}\}/);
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
    for (const [name, content] of [["ci.yml", CI], ["release.yml", RELEASE]] as const) {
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

  it("hardens Dockerfile with digest-pinned Node 22, UID 10001, tini, APT_REFRESH, and HEALTHCHECK", () => {
    expect(DOCKERFILE).toMatch(/node:22-bookworm-slim@sha256:[0-9a-f]{64}/);
    expect(DOCKERFILE).toMatch(/ARG APT_REFRESH=/);
    expect(DOCKERFILE).toMatch(/USER 10001:10001/);
    expect(DOCKERFILE).toContain("/usr/bin/tini");
    expect(DOCKERFILE).toContain("HEALTHCHECK");
    expect(DOCKERFILE).toContain("npm ci --omit=dev");
  });
});
