import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../scripts/check-public-leaks.sh");

function runGuard(files: string[]): { ok: boolean; output: string } {
  try {
    const out = execFileSync("bash", [SCRIPT, ...files], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, output: out };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

function withTempFile(content: string, fn: (file: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-leaks-"));
  const file = path.join(dir, "sample.txt");
  try {
    fs.writeFileSync(file, content, "utf8");
    fn(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("scripts/check-public-leaks.sh", () => {
  it("passes on clean documentation addresses, neutral paths, allowlisted emails and systemd units", () => {
    withTempFile(
      [
        "host=192.0.2.10",
        "tunnel=10.20.0.1",
        "path=/home/pi/logs/app.log",
        "contact=dev@0xwulf.dev",
        "example=admin@example.com",
        "unit=wg-quick@wg-pideck.service",
        "pg=postgresql@18-main.service",
      ].join("\n"),
      (file) => {
        const res = runGuard([file]);
        expect(res.ok, res.output).toBe(true);
        expect(res.output).toContain("check-public-leaks: OK");
      },
    );
  });

  it("stores only well-formed SHA-256 fingerprints (a malformed one never matches)", () => {
    const block = /const forbidden = new Set\(\[([\s\S]*?)\]\)/.exec(fs.readFileSync(SCRIPT, "utf8"))![1];
    const fingerprints = [...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    expect(fingerprints.length).toBeGreaterThan(0);
    for (const f of fingerprints) expect(f).toMatch(/^[0-9a-f]{64}$/);
  });

  it("blocks a fingerprinted hostname without revealing it and accepts synthetic fleet names", () => {
    const forbidden = ["pi", "apps", "2"].join("");
    withTempFile(`host=${forbidden}\n`, (file) => {
      const res = runGuard([file]);
      expect(res.ok, res.output).toBe(false);
      expect(res.output).toContain("salted SHA-256");
      expect(res.output).not.toContain(forbidden);
    });
    withTempFile("host=pi-media\n", (file) => {
      const res = runGuard([file]);
      expect(res.ok, res.output).toBe(true);
    });
  });

  it("fails on private 192.168.x.x IPv4 addresses", () => {
    const privateIp = ["192", "168", "99", "10"].join(".");
    withTempFile(`PIDECK_AGENT_BIND=${privateIp}\n`, (file) => {
      const res = runGuard([file]);
      expect(res.ok).toBe(false);
      expect(res.output).toContain("192.168");
    });
  });

  it("fails on non-placeholder /home/<user>/ paths", () => {
    withTempFile("LOG=/home/alice/logs/pideck.log\n", (file) => {
      const res = runGuard([file]);
      expect(res.ok).toBe(false);
      expect(res.output).toContain("/home/<user>/");
    });
  });

  it("fails on non-allowlisted e-mail addresses", () => {
    withTempFile("Author: alice@personal.net\n", (file) => {
      const res = runGuard([file]);
      expect(res.ok).toBe(false);
      expect(res.output).toContain("Non-allowlisted e-mail");
    });
  });

  it.each([
    ["10.x", ["bind=10", "99", "3", "4"].join(".")],
    ["172.16-31.x", ["hub 172", "20", "5", "6"].join(".")],
    ["CGNAT", ["via 100", "101", "7", "8"].join(".")],
    ["ULA", ["peer ", "fd", "ab:cdef::7"].join("")],
    ["quoted home path", ['"', "/home/", 'alice/x"'].join("")],
    ["bare home path", ["cd /home/", "alice"].join("")],
    ["home path next to an allowed one", ["/home/pi/a /home/", "alice/b"].join("")],
    ["mail next to an allowed one", ["dev@0xwulf.dev alice@", "personal.net"].join("")],
  ])("finds: %s (CICD-007)", (_name, line) => {
    withTempFile(`${line}\n`, (file) => {
      const res = runGuard([file]);
      expect(res.ok, res.output).toBe(false);
      expect(res.output).toContain("sample.txt:1");
    });
  });
});
