// The hub's own journald and Docker logs in its Logs tab (4.1).
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { REDACTED } from "../../server/services/agent-logs/redact";
import { agentLogConfig } from "../../server/services/agent-logs/sources";
import { createHubSources } from "../../server/services/hub-log-sources";

let log: string[] = [];
const exec = vi.fn(async (_cmd: string, args: string[]) => {
  const n = Number(args[args.indexOf("-n") + 1]);
  return { stdout: log.slice(-n).map((l) => `${l}\n`).join(""), stderr: args.includes("secret.service") ? "not seeing messages from other users" : "" };
});
const env = (extra: Record<string, string>) => agentLogConfig(extra as NodeJS.ProcessEnv, () => {});
const ON = { PIDECK_AGENT_LOGS: "on", PIDECK_AGENT_JOURNAL_UNITS: "web.service,user:sync,secret.service,-n5,$(id)" };
const ID = "journal_web_service";
const pem = (edge: "BEGIN" | "END") => `-----${edge} PRIVATE ${"KEY"}-----`;

beforeAll(async () => {
  vi.spyOn(await import("../../server/services/unavailable"), "hasTool").mockReturnValue(true);
});
beforeEach(() => {
  log = Array.from({ length: 5 }, (_, i) => `2026-12-24T10:00:0${i}+0100 host web[1]: line ${i}`);
  exec.mockClear();
});

describe("what is listed", () => {
  it("nothing without PIDECK_AGENT_LOGS=on, and nothing is run", async () => {
    for (const off of [{}, { ...ON, PIDECK_AGENT_LOGS: "" }, { PIDECK_AGENT_LOGS: "on" }] as Record<string, string>[]) {
      const s = createHubSources(env(off), { exec });
      expect(await s.list()).toEqual([]);
      expect(s.has(ID)).toBe(false);
      expect(s.has("docker_web")).toBe(false);
    }
    expect(exec).not.toHaveBeenCalled();
  });
  it("the configured units, the unreadable ones with a hint for the hub", async () => {
    const s = createHubSources(env(ON), { exec });
    expect((await s.list()).map((l) => [l.id, l.source, l.unreadable])).toEqual([
      [ID, "journal", undefined],
      ["journal_user_sync", "journal", undefined],
      ["journal_secret_service", "journal", "No permission: add PiDeck's user to systemd-journal or adm, then restart PiDeck."],
    ]);
    await s.list();
    expect(exec).toHaveBeenCalledTimes(3); // the list is cached
  });
  it("Docker without a daemon is one entry with a hint", async () => {
    const s = createHubSources(env({ PIDECK_AGENT_LOGS: "on", PIDECK_AGENT_DOCKER_LOGS: "on", PIDECK_AGENT_DOCKER_SOCKET: "/nonexistent/docker.sock" }));
    expect(await s.list()).toEqual([expect.objectContaining({ id: "docker_", source: "docker", unreadable: expect.stringMatching(/Docker isn't running/) })]);
    await expect(s.tail("docker_web", 10, undefined)).rejects.toMatchObject({ status: 503 });
  });
});

describe("follow", () => {
  /** What the browser does with the answers. */
  function reader(n = 1000) {
    const s = createHubSources(env(ON), { exec });
    let cursor: string | undefined;
    let lines: string[] = [];
    let pending: string[] = [];
    return {
      async poll() {
        const r = await s.follow(ID, cursor, n);
        const text = r.lines.map((l) => l.text);
        if (!r.unchanged) {
          lines = [...(cursor === undefined || r.restarted ? [] : lines), ...text.slice(0, text.length - r.pending)];
          pending = text.slice(text.length - r.pending);
        }
        cursor = r.cursor;
        return r;
      },
      get text() { return [...lines, ...pending]; },
    };
  }
  it("sends only what is new; quiet answers are small", async () => {
    const r = reader();
    expect(await r.poll()).toMatchObject({ restarted: null, unchanged: false });
    const quiet = await r.poll();
    expect(quiet.unchanged).toBe(true);
    expect(JSON.stringify(quiet).length).toBeLessThan(1000);
    log.push("new 1", "new 2 token=abc123");
    expect((await r.poll()).lines.length).toBeLessThanOrEqual(3);
    expect(r.text).toEqual([...log.slice(0, 6), `new 2 token=${REDACTED}`]);
  });
  it("lines without a time that repeat are never dropped", async () => {
    log = ["ok", "ok", "ok"];
    const r = reader();
    for (let i = 0; i < 80; i++) {
      await r.poll();
      expect(r.text).toEqual(log);
      log.push(...Array<string>(1 + (i % 3)).fill("ok"));
    }
  });
  it("more new lines than are read: the end again, and it says so", async () => {
    const r = reader(10);
    await r.poll();
    log.push(...Array.from({ length: 3000 }, (_, i) => `burst ${i}`));
    expect(await r.poll()).toMatchObject({ restarted: "behind", truncated: true });
    expect(r.text).toHaveLength(10);
  });
  it("a key in parts is never shown, also with few lines", async () => {
    const r = reader(5);
    const full = "FAKEKEYBODY00000".repeat(4);
    for (const line of [pem("BEGIN"), ...Array<string>(30).fill(full), "FAKEend=", pem("END"), "after"]) {
      await r.poll();
      log.push(line);
      expect(r.text.join("\n")).not.toMatch(/FAKE/);
    }
    await r.poll();
    expect(r.text.join("\n")).not.toMatch(/FAKE/);
    expect(r.text.at(-1)).toBe("after");
  });
  it("2,000 very long lines don't hold up the hub, and only the new line is sent", async () => {
    const line = (i: number) => `${i} ${"long ".repeat(6400)}`;
    log = Array.from({ length: 2000 }, (_, i) => line(i));
    const r = reader(1000);
    await r.poll();
    log.push(line(2000));
    const t = performance.now();
    const next = await r.poll();
    expect(performance.now() - t).toBeLessThan(1500); // 7 s before
    expect(next.restarted).toBeNull();
    expect(next.lines.map((l) => l.text.slice(0, 5))).toEqual(["1999 ", "2000 "]); // the last one was still pending
    expect((await r.poll()).unchanged).toBe(true);
  });
  it("a key that began before what is read stays hidden, also without its END", async () => {
    const body = "FAKEKEYBODY00000".repeat(4);
    const wide = Array.from({ length: 70 }, () => "z ".repeat(35_000));
    log = [pem("BEGIN"), body, ...wide, body, body];
    const r = reader(1000);
    for (let i = 0; i < 2; i++) {
      await r.poll();
      expect(r.text.join("\n")).not.toContain("FAKE");
      log.push(body);
    }
    log = [pem("BEGIN"), body, pem("END"), ...wide, "plain"];
    const closed = reader(1000);
    await closed.poll();
    expect(closed.text.at(-1)).toBe("plain");
  });
  it("made-up cursors get the end of the log", async () => {
    const s = createHubSources(env(ON), { exec });
    for (const c of ["", "a.b.c", "x.-1.y", "x.99999.y", "x.1e9.y"]) expect((await s.follow(ID, c, 10)).lines, c).toHaveLength(5);
  });
});

describe("over HTTP", () => {
  let server: http.Server;
  let base = "";
  beforeAll(async () => {
    vi.resetModules();
    vi.stubEnv("PIDECK_AGENT_LOGS", "on");
    vi.stubEnv("PIDECK_AGENT_JOURNAL_UNITS", ON.PIDECK_AGENT_JOURNAL_UNITS);
    vi.doMock("node:child_process", async (original) => ({
      ...(await original<typeof import("node:child_process")>()),
      execFile: (cmd: string, args: string[], _o: unknown, done: (e: Error | null, out: string, err: string) => void) => void exec(cmd, args).then((r) => done(null, r.stdout, r.stderr)),
    }));
    vi.spyOn(await import("../../server/services/unavailable"), "hasTool").mockReturnValue(true);
    const { default: router } = await import("../../server/routes/hostLogs");
    server = http.createServer(express().use("/logs", router)).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/logs`;
  });
  afterAll(async () => {
    vi.doUnmock("node:child_process");
    vi.unstubAllEnvs();
    await new Promise((r) => server.close(r));
  });

  it("listed, read with a filter and followed like a file", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    log.push("web login token=abc123");
    expect(((await (await fetch(base)).json()) as { id: string }[]).map((l) => l.id)).toContain(ID);
    const res = await fetch(`${base}/${ID}?tail=50&grep=token`);
    expect(res.headers.get("x-pideck-redacted")).toBe("1");
    expect(await res.text()).toBe(`web login token=${REDACTED}`);
    expect(await (await fetch(`${base}/${ID}?grep=abc123`)).text()).toBe("");
    expect(await (await fetch(`${base}/${ID}/follow?tail=50`)).json()).toMatchObject({ restarted: null, unchanged: false });
  });
  it("nothing from the request reaches journalctl", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const MARK = "zzmarkzz";
    for (const url of [`${ID}?grep=${MARK}&tail=${MARK}&unit=${MARK}`, `${ID}/follow?after=${MARK}.5.${MARK}&grep=${MARK}`, `journal_${MARK}`, `journal_--root=${MARK}`, `${ID}%20-u%20${MARK}`, `docker_${MARK}`, `${ID}/search?q=${MARK}`]) await fetch(`${base}/${url}`);
    expect(exec.mock.calls.length).toBeGreaterThan(0);
    for (const [cmd, args] of exec.mock.calls) {
      expect(cmd).toBe("journalctl");
      expect(args.join(" ")).toMatch(/^(-u|--user-unit) (web\.service|sync|secret\.service) -n \d{1,4} --no-pager -q -o short-iso$/);
    }
    for (const bad of [`journal_${MARK}`, "journal_secret", `docker_${MARK}`, `${ID}/download`]) expect((await fetch(`${base}/${bad}`)).status, bad).toBe(404);
    expect((await fetch(`${base}/journal_secret_service`)).status).toBe(409);
    expect((await fetch(`${base}/${ID}?grep=a&grep=b`)).status).toBe(400);
  });
});
