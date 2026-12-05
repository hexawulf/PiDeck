import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { agentFixtureHost } from "../../server/config";
import { createAgentApp } from "../../server/agent";
import { createHostHub } from "../../server/hosts";

const TOKEN = "fixture-agent-test-token-0123456789abcdef";
const TOKEN_SHA = crypto.createHash("sha256").update(TOKEN).digest("hex");
const FIXED_CLOCK = Date.UTC(2026, 11, 5, 14, 15, 0);

let closeServer: (() => Promise<void>) | null = null;
afterEach(async () => {
  if (closeServer) {
    await closeServer();
    closeServer = null;
  }
});

async function startFixtureServer(fixtureHost: "pi-media" | "vps-edge" | "nas" | null) {
  const app = createAgentApp({
    tokenSha256: TOKEN_SHA,
    fixtureHost,
    now: () => FIXED_CLOCK,
  });
  const server = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

describe("fixture agent configuration guard", () => {
  it("is disabled by default and requires BOTH PIDECK_MODE=agent and a valid PIDECK_AGENT_FIXTURE", () => {
    expect(agentFixtureHost({})).toBeNull();
    expect(agentFixtureHost({ PIDECK_MODE: "agent" })).toBeNull();
    expect(agentFixtureHost({ PIDECK_AGENT_FIXTURE: "pi-media" })).toEqual({
      error: expect.stringContaining("PIDECK_MODE=agent"),
    });
    expect(agentFixtureHost({ PIDECK_MODE: "agent", PIDECK_AGENT_FIXTURE: "unknown-host" })).toEqual({
      error: expect.stringContaining("must be one of"),
    });
    expect(agentFixtureHost({ PIDECK_MODE: "agent", PIDECK_AGENT_FIXTURE: "pi-media" })).toBe("pi-media");
    expect(agentFixtureHost({ PIDECK_MODE: "agent", PIDECK_AGENT_FIXTURE: "vps-edge" })).toBe("vps-edge");
    expect(agentFixtureHost({ PIDECK_MODE: "agent", PIDECK_AGENT_FIXTURE: "nas" })).toBe("nas");
  });
});

describe("fixture agent HTTP boundary and hub badge propagation", () => {
  it("enforces bearer auth and exact GET allowlist, reports fixture:true, and serves synthetic payloads", async () => {
    const base = await startFixtureServer("pi-media");

    // Auth is required even in fixture mode
    expect((await fetch(`${base}/api/agent/info`)).status).toBe(401);

    const authHeaders = { authorization: `Bearer ${TOKEN}` };
    const infoRes = await fetch(`${base}/api/agent/info`, { headers: authHeaders });
    expect(infoRes.status).toBe(200);
    const info = await infoRes.json();
    expect(info.fixture).toBe(true);
    expect(info.hostname).toBe("pi-media");

    // Non-GET and non-allowlisted paths stay refused
    expect((await fetch(`${base}/api/system/update`, { method: "POST", headers: authHeaders })).status).toBe(404);
    expect((await fetch(`${base}/api/auth/me`, { headers: authHeaders })).status).toBe(404);

    // Sample, metrics, and redacted logs work through the real allowlist
    const sys = await (await fetch(`${base}/api/system/info`, { headers: authHeaders })).json();
    expect(sys.hostname).toBe("pi-media");
    expect(sys.temperature).toBeGreaterThan(70);

    const sample = await (await fetch(`${base}/api/agent/sample`, { headers: authHeaders })).json();
    expect(sample.hostname).toBe("pi-media");
    expect(sample.cpu.total).toBeGreaterThan(0);

    const logTail = await (await fetch(`${base}/api/agent/logs/journal_media_sync?lines=50`, { headers: authHeaders })).json();
    expect(logTail.redacted).toBeGreaterThan(0);
    expect(logTail.lines.join("\n")).toContain("[REDACTED]");

    // Hub surfaces fixture: true on HostSummary
    const hub = createHostHub({
      hosts: [{ id: "pi-media", label: "pi-media", url: base, token: TOKEN }],
      cacheMs: 0,
    });
    const list = await hub.list();
    const remote = list.find((h) => h.id === "pi-media");
    expect(remote).toMatchObject({ id: "pi-media", status: "online", fixture: true, logs: true, services: true });
  });

  it("does not expose fixture flag when fixtureHost is unset", async () => {
    const base = await startFixtureServer(null);
    const info = await (await fetch(`${base}/api/agent/info`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    expect(info.fixture).toBeUndefined();
  });
});
