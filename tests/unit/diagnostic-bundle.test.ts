import { describe, expect, it } from "vitest";
import { createDiagnosticBundle, DIAGNOSTIC_MAX_BYTES, DIAGNOSTIC_MAX_LINE_BYTES, DIAGNOSTIC_MAX_LINES } from "../../server/services/diagnostic-bundle";

const host = { id: "agent-1", label: "not exported", status: "online", version: "2.14.1", protocolVersion: 1, lastSeen: "2026-11-29T00:00:00.000Z", capabilities: { sample: true, logs: true, services: true, paths: true } };
const alert = { type: "temperature", severity: "warning", startedAt: new Date("2026-11-29T00:00:00Z"), resolvedAt: null };

describe("redacted diagnostic bundle", () => {
  it("keeps an explicit field allowlist and redacts canary secrets in opted-in logs", () => {
    const canaries = [
      "Bearer bearer-canary-secret",
      "session_token=token-canary-secret",
      "Authorization: Basic auth-canary-secret",
      "cookie: session-canary-secret",
      "DATABASE_URL=postgres://user:db-canary-secret@db/app",
      "WEBHOOK_SECRET=notify-webhook-canary-secret",
      "ntfy_token=notify-ntfy-canary-secret",
    ];
    const { bundle, text } = createDiagnosticBundle({ host, alerts: [alert], sample: { at: "2026-11-29T00:00:00Z", cpu: 4, memory: 20, temperature: null, diskUsage: 80, path: "/secret/path" } as never, generatedAt: new Date("2026-11-29T00:01:00Z"), hours: 24, logLines: canaries, logSource: "file_project" });
    for (const canary of [
      "bearer-canary-secret",
      "token-canary-secret",
      "auth-canary-secret",
      "session-canary-secret",
      "db-canary-secret",
      "notify-webhook-canary-secret",
      "notify-ntfy-canary-secret",
    ]) expect(text).not.toContain(canary);
    expect(text).not.toContain("DATABASE_URL");
    expect(text).not.toContain("/secret/path");
    expect(text).not.toContain("not exported");
    expect(bundle.manifest.logsIncluded).toBe(true);
    expect(bundle.logs?.redacted).toBeGreaterThanOrEqual(5);
    expect(Object.keys(bundle.alerts[0])).toEqual(["type", "severity", "startedAt", "resolvedAt"]);
    expect(bundle.host.sample).toEqual({ at: "2026-11-29T00:00:00Z", cpu: 4, memory: 20, temperature: null, diskUsage: 80 });
    expect(Buffer.byteLength(text)).toBeLessThan(DIAGNOSTIC_MAX_BYTES);
  });

  it("omits logs unless opted in and applies line and per-line caps", () => {
    const { bundle } = createDiagnosticBundle({ host, alerts: [], sample: null, generatedAt: new Date("2026-11-29T00:00:00Z"), hours: 1 });
    expect(bundle.manifest.logsIncluded).toBe(false);
    expect(bundle).not.toHaveProperty("logs");
    const many = createDiagnosticBundle({ host, alerts: [], sample: null, generatedAt: new Date("2026-11-29T00:00:00Z"), hours: 1, logLines: Array.from({ length: 70 }, (_, i) => `${i}:${"x".repeat(6000)}`) });
    expect(many.bundle.logs?.lines).toHaveLength(DIAGNOSTIC_MAX_LINES);
    expect(many.bundle.logs?.lines.every((line) => Buffer.byteLength(line) <= DIAGNOSTIC_MAX_LINE_BYTES)).toBe(true);
    expect(Buffer.byteLength(many.text)).toBeLessThan(DIAGNOSTIC_MAX_BYTES);
  });
});
