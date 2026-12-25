import { describe, expect, it, vi } from "vitest";
import { createDemoAdapter } from "@/demo/demo-adapter";
import { alertHistoryResponseSchema, auditResponseSchema } from "@shared/api-schemas";

describe("createDemoAdapter", () => {
  const FIXED_ONLINE = Date.UTC(2026, 11, 5, 14, 15, 0); // vps-edge online (min 15 of 40-min cycle), pi-media hot
  const FIXED_OFFLINE = Date.UTC(2026, 11, 5, 12, 36, 0); // vps-edge offline (min 36 of 40-min cycle)

  it("answers hub and remote host GET endpoints without touching fetch", async () => {
    const notifyReadOnly = vi.fn();
    const adapter = createDemoAdapter({ clock: () => FIXED_ONLINE, notifyReadOnly });

    const me = await (await adapter("GET", "/api/auth/me")).json();
    expect(me).toMatchObject({ authenticated: true, authMethod: "demo" });
    expect(me.firebase).toBeUndefined();

    const hosts = await (await adapter("GET", "/api/hosts")).json();
    expect(hosts.map((h: { id: string }) => h.id)).toEqual(["local", "pi-media", "vps-edge", "nas"]);

    const sys = await (await adapter("GET", "/api/hosts/pi-media/system/info")).json();
    expect(sys.hostname).toBe("pi-media");
    expect(sys.temperature).toBeGreaterThan(70);

    const logRes = await adapter("GET", "/api/hostlogs/app_backup?tail=50");
    expect(logRes.status).toBe(200);
    expect(Number(logRes.headers.get("X-PiDeck-Redacted"))).toBeGreaterThan(0);
    const logText = await logRes.text();
    expect(logText).toContain("[REDACTED]");
    expect(logText).not.toContain("hunter2");

    const remoteLog = await (await adapter("GET", "/api/hosts/pi-media/agent/logs/journal_media_sync?lines=40")).json();
    expect(remoteLog.redacted).toBeGreaterThan(0);
    expect(remoteLog.lines.join("\n")).toContain("[REDACTED]");

    expect(notifyReadOnly).not.toHaveBeenCalled();
  });

  it("answers the alert history page by page, filtered, and as CSV", async () => {
    const adapter = createDemoAdapter({ clock: () => FIXED_ONLINE, notifyReadOnly: vi.fn() });
    const read = async (q: string) => alertHistoryResponseSchema.parse(await (await adapter("GET", `/api/alerts/history${q}`)).json());
    const first = await read("");
    const second = await read(`?before=${first.next}`);
    expect(first.items).toHaveLength(50);
    expect(second.total).toBeNull();
    const ids = [...first.items, ...second.items].map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    const nas = await read("?host=nas&type=disk");
    expect(nas.total).toBeGreaterThan(5);
    expect(nas.items.every((a) => a.hostId === "nas" && a.type === "disk")).toBe(true);
    const csv = await (await adapter("GET", "/api/alerts/history.csv?host=nas&type=disk")).text();
    expect(csv.trimEnd().split("\r\n")).toHaveLength(nas.total! + 1);
  });

  it("answers the audit log page by page, filtered, and as files", async () => {
    const adapter = createDemoAdapter({ clock: () => FIXED_ONLINE, notifyReadOnly: vi.fn() });
    const read = async (q: string) => auditResponseSchema.parse(await (await adapter("GET", `/api/audit${q}`)).json());
    const first = await read("");
    const ids = [...first.items, ...(await read(`?before=${first.next}`)).items].map((a) => a.id);
    expect(new Set(ids).size).toBe(100);
    const failed = await read("?area=auth&result=failed");
    expect(failed.total).toBeGreaterThan(10);
    expect(failed.items.every((a) => a.action === "auth.sign-in" && a.actor === null)).toBe(true);
    const text = async (ext: string) => (await (await adapter("GET", `/api/audit.${ext}?area=auth&result=failed`)).text()).trimEnd().split("\n");
    expect(await text("csv")).toHaveLength(failed.total! + 1);
    expect(await text("ndjson")).toHaveLength(failed.total!);
  });

  it("returns 502 offline payload when vps-edge is in its scheduled outage window", async () => {
    const adapter = createDemoAdapter({ clock: () => FIXED_OFFLINE, notifyReadOnly: vi.fn() });
    const res = await adapter("GET", "/api/hosts/vps-edge/system/info");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ offline: true, host: "vps-edge" });
  });

  it("intercepts mutations with read-only notification and leaves state unchanged", async () => {
    const notifyReadOnly = vi.fn();
    const adapter = createDemoAdapter({ clock: () => FIXED_ONLINE, notifyReadOnly });

    const res = await adapter("POST", "/api/docker/containers/a1b2c3d40001/restart");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, demo: true, message: "Demo is read-only" });
    expect(notifyReadOnly).toHaveBeenCalledTimes(1);

    const put = await adapter("PUT", "/api/alert-policies", { temperatureThreshold: 99 });
    expect(put.status).toBe(200);
    expect(notifyReadOnly).toHaveBeenCalledTimes(2);
    const policies = await (await adapter("GET", "/api/alert-policies")).json();
    expect(policies.temperatureThreshold).toBe(70);
  });

  it("returns 404 for unknown hosts or routes", async () => {
    const adapter = createDemoAdapter({ clock: () => FIXED_ONLINE, notifyReadOnly: vi.fn() });
    expect((await adapter("GET", "/api/hosts/nope/system/info")).status).toBe(404);
    expect((await adapter("GET", "/api/nonexistent")).status).toBe(404);
  });
});
