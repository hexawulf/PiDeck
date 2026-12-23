import { redactLines } from "./agent-logs/redact";

export const DIAGNOSTIC_MAX_BYTES = 256 * 1024;
export const DIAGNOSTIC_MAX_LINES = 50;
export const DIAGNOSTIC_MAX_LINE_BYTES = 4096;
export const DIAGNOSTIC_MAX_HOURS = 24;

export type DiagnosticHost = {
  id: string; label: string; status: string; version: string | null; protocolVersion?: number | null; lastSeen: string | null;
  capabilities?: { sample: boolean; logs: boolean; services: boolean; paths: boolean };
};
export type DiagnosticAlert = { type: string; severity: string; startedAt: Date; resolvedAt: Date | null };
export type DiagnosticSample = { at: string; cpu: number | null; memory: number | null; temperature: number | null; diskUsage: number | null };

function boundedLine(line: string) {
  let out = line;
  while (Buffer.byteLength(out, "utf8") > DIAGNOSTIC_MAX_LINE_BYTES) out = out.slice(0, Math.max(1, Math.floor(out.length * 0.9)));
  return out;
}

function scrubBundleLine(line: string) {
  let count = 0;
  const configSafe = line.replace(/\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*=\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/g, () => { count++; return "[CONFIG]=[REDACTED]"; });
  const text = configSafe.replace(/(?<![:A-Za-z0-9])\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+/g, () => { count++; return "[PATH]"; });
  return { text, count };
}

export function createDiagnosticBundle(input: {
  host: DiagnosticHost;
  alerts: DiagnosticAlert[];
  sample: DiagnosticSample | null;
  generatedAt: Date;
  hours: number;
  logLines?: string[] | undefined;
  logSource?: string | undefined;
  logsTruncated?: boolean | undefined;
}) {
  let redacted = 0;
  const lines = input.logLines?.slice(-DIAGNOSTIC_MAX_LINES).map(boundedLine);
  const logs = lines && redactLines(lines).map((result) => {
    const scrubbed = scrubBundleLine(result.text);
    redacted += result.count + scrubbed.count;
    return scrubbed.text;
  });
  const bundle = {
    manifest: {
      format: "pideck-diagnostic-bundle",
      version: 1,
      generatedAt: input.generatedAt.toISOString(),
      hostId: input.host.id,
      timeRangeHours: input.hours,
      logsIncluded: !!logs,
      caps: { bytes: DIAGNOSTIC_MAX_BYTES, lines: DIAGNOSTIC_MAX_LINES, lineBytes: DIAGNOSTIC_MAX_LINE_BYTES },
    },
    host: {
      id: input.host.id, status: input.host.status, version: input.host.version,
      protocolVersion: input.host.protocolVersion ?? null, lastSeen: input.host.lastSeen,
      capabilities: input.host.capabilities ?? null,
      sample: input.sample ? { at: input.sample.at, cpu: input.sample.cpu, memory: input.sample.memory, temperature: input.sample.temperature, diskUsage: input.sample.diskUsage } : null,
    },
    alerts: input.alerts.map((alert) => ({ type: alert.type, severity: alert.severity, startedAt: alert.startedAt.toISOString(), resolvedAt: alert.resolvedAt?.toISOString() ?? null })),
    ...(logs ? { logs: { source: input.logSource ?? "configured-agent-source", lines: logs, truncated: input.logsTruncated ?? false, redacted } } : {}),
  };
  const text = JSON.stringify(bundle);
  if (Buffer.byteLength(text, "utf8") > DIAGNOSTIC_MAX_BYTES) throw new Error("Diagnostic bundle exceeds the byte limit");
  return { bundle, text };
}
