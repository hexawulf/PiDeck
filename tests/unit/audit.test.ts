// audit() (4.1): the line, the row, the limits, and a database that is down.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAudit, type AuditActor, type AuditEvent } from "../../server/services/audit";
import type { NewAuditRow } from "../../server/services/audit-store";
import { programOf } from "../../server/services/cron";

const WHO: AuditActor = { user: 1, ip: "198.51.100.7" };
let rows: NewAuditRow[] = [];
let lines: string[] = [];
let warnings: string[] = [];
let pruned: Date[] = [];
let broken: Error | null = null;

function make() {
  return createAudit({
    store: {
      add: async (r) => { if (broken) throw broken; rows.push(...r); },
      prune: async (d) => void pruned.push(d),
      page: async () => [], count: async () => 0,
    },
    keepDays: () => 365,
    logger: { log: (m: string) => void lines.push(m), warn: (m: string) => void (m.startsWith("[audit-log]") ? warnings : lines).push(m) },
  });
}
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-24T08:00:00Z"), toFake: ["setTimeout", "Date"] });
  [rows, lines, warnings, pruned, broken] = [[], [], [], [], null];
});
afterEach(() => vi.useRealTimers());

describe("the line and the row", () => {
  // The lines as 4.0.5 wrote them: people search their logs for these.
  it.each<[AuditEvent, string, Partial<NewAuditRow>]>([
    [{ area: "docker", action: "restart", fields: { container: "nginx" }, result: "ok" }, "[audit] docker action=restart container=nginx result=ok user=1 ip=198.51.100.7", { action: "docker.restart", target: "nginx", result: "ok" }],
    [{ area: "cron", action: "run", fields: { command: '"/x/a.sh --key 1"' }, target: "/x/a.sh", result: "exit:2" }, '[audit] cron action=run command="/x/a.sh --key 1" result=exit:2 user=1 ip=198.51.100.7', { target: "/x/a.sh", result: "exit:2" }],
    [{ area: "cron", action: "run", result: "conflict", level: "warn" }, "[audit] cron action=run result=conflict user=1 ip=198.51.100.7", { target: null }],
    [{ area: "diagnostic-bundle", fields: { host: "nas", logs: true }, result: "ok" }, "[audit] diagnostic-bundle host=nas logs=true result=ok user=1 ip=198.51.100.7", { action: "diagnostic-bundle", target: "host=nas logs=true" }],
    [{ area: "notification-channel", action: "update", fields: { id: 3, type: "ntfy", fields: "name,url" }, result: "ok" }, "[audit] notification-channel action=update id=3 type=ntfy fields=name,url result=ok user=1 ip=198.51.100.7", { target: "id=3 type=ntfy fields=name,url" }],
    [{ area: "quiet-window", action: "create", fields: { host: "all", minutes: 60 }, result: "ok" }, "[audit] quiet-window action=create host=all minutes=60 result=ok user=1 ip=198.51.100.7", {}],
    [{ area: "local-log", action: "read", fields: { id: "home_a" } }, "[audit] local-log action=read id=home_a user=1 ip=198.51.100.7", { result: "ok", target: "home_a" }],
    [{ area: "auth", action: "logout", result: "ok" }, "[audit] auth action=logout result=ok user=1 ip=198.51.100.7", { action: "auth.logout" }],
  ])("%j", async (event, line, row) => {
    const audit = make();
    audit(event, WHO);
    await audit.settled();
    expect(lines).toEqual([line]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ at: new Date("2026-12-24T08:00:00Z"), actor: "user 1", address: "198.51.100.7", ...row });
  });

  it("control characters, secrets and URLs don't get into a row", async () => {
    const audit = make();
    const key = ["gh", "p_", "a1B2".repeat(9)].join("");
    audit({ area: "docker", action: "stop", fields: { container: `x\n[audit] forged https://u:pw@example.org/hook?t=1 ${key} password=hunter22` }, result: "error" }, { user: 1, email: "a\u001b[2Jb@example.org", ip: "1.2.3.4\nx" });
    await audit.settled();
    const text = JSON.stringify(rows[0]);
    for (const bad of ["\\n", "\\u001b", "example.org/hook", "u:pw", key, "hunter22"]) expect(text).not.toContain(bad);
    expect(rows[0]).toMatchObject({ actor: "ab@example.org", address: "1.2.3.4 x" });
    expect(lines[0]).not.toContain("\n");
  });
  it("names and ids are stored as they are", async () => {
    const audit = make();
    const names = ["3f2a".repeat(16), "home_nginx_access_log_2_gz", "/usr/local/bin/backup.sh", "journal_media_sync", "my-app_1.web"];
    for (const container of names) audit({ area: "docker", action: "stop", fields: { container }, result: "ok" }, WHO);
    await audit.settled();
    expect(rows.map((r) => r.target)).toEqual(names);
  });
});

describe("a cron command's target is the program, never its arguments", () => {
  it.each([
    ["/usr/local/bin/backup.sh --token abc", "/usr/local/bin/backup.sh"], ["TOKEN=abc PW='x' curl -fsS https://hc.example.org/uuid", "curl"],
    ["bash /opt/x.sh secret", "/opt/x.sh"], ["bash -c 'curl https://x'", "bash"], ["sudo /usr/bin/apt update", "/usr/bin/apt"], ["$(cat /etc/key) x", "a command"],
    ["curl -u me:pw https://x", "curl"], ["A=1", "a command"], ["", "a command"], ["python3 /srv/job.py --key=1", "/srv/job.py"], ["cd /srv && ./run", "cd"],
    ['PASSWORD="correct horse battery" /usr/bin/backup', "a command"], ["PW='a horse b' x", "a command"], ["PW=my\\ horse /usr/bin/x", "a command"], ["PW=$(cat horse x) /usr/bin/x", "a command"], ["PW=`cat horse` x", "a command"],
    ["A=1;/usr/bin/login horse", "a command"], ["A=1&&/usr/bin/login horse", "a command"], ["A=1|/usr/bin/login horse", "a command"],
  ])("%j → %s", (command, want) => {
    expect(programOf(command)).toBe(want);
  });
});

describe("a database that is down", () => {
  it("the caller goes on, every line is written, and one warning says what is missing", async () => {
    const audit = make();
    broken = new Error("connect ECONNREFUSED");
    for (let i = 0; i < 5; i++) {
      expect(() => audit({ area: "docker", action: "stop", fields: { container: `c${i}` }, result: "ok" }, WHO)).not.toThrow();
      await audit.settled();
    }
    expect(lines).toHaveLength(5);
    expect(warnings).toEqual(["[audit-log] 1 entry not stored, only in this log: connect ECONNREFUSED"]);
    await vi.advanceTimersByTimeAsync(60_000);
    audit({ area: "docker", action: "stop", fields: { container: "c5" }, result: "ok" }, WHO);
    await audit.settled();
    expect(warnings[1]).toContain("5 entries not stored");
    broken = null;
    audit({ area: "docker", action: "stop", fields: { container: "c6" }, result: "ok" }, WHO);
    await audit.settled();
    expect(rows.map((r) => r.target)).toEqual(["c6"]);
  });
  it("if only the clean-up fails, nothing is said to be missing", async () => {
    const said: string[] = [];
    const audit = createAudit({ store: { add: async (r) => void rows.push(...r), prune: async () => { throw new Error("lock timeout"); }, page: async () => [], count: async () => 0 }, logger: { log() {}, warn: (m: string) => void said.push(m) } });
    audit({ area: "cron", action: "run" }, WHO);
    await audit.settled();
    expect(rows).toHaveLength(1);
    expect(said).toEqual(["[audit-log] old entries not removed, next try in an hour: lock timeout"]);
  });
  it("one that hangs keeps a bounded number of rows", async () => {
    let go = () => {};
    const stored: NewAuditRow[] = [];
    const audit = createAudit({
      store: { add: (r) => new Promise((ok) => { go = () => { go = () => {}; stored.push(...r); ok(); }; }), prune: async () => {}, page: async () => [], count: async () => 0 },
      keepDays: () => 1, logger: { log: () => {}, warn: (m: string) => void warnings.push(m) },
    });
    for (let i = 0; i < 2000; i++) audit({ area: "x", fields: { i } }, WHO);
    expect(warnings).toHaveLength(1);
    const done = audit.settled();
    for (let i = 0; i < 20; i++) { go(); await vi.advanceTimersByTimeAsync(1); }
    await done;
    expect(stored.length).toBe(501);
    expect(stored.map((r) => Number(r.target))).toEqual([...stored.keys()]);
  });
});

describe("failed sign-ins", () => {
  const fail = (audit: ReturnType<typeof make>, i = 0) => audit({ area: "auth", action: "sign-in", target: "password", result: "invalid_password", line: `[auth] sign-in ${i}`, level: "warn", anonymous: true }, { ip: `203.0.113.${i % 250}` });

  it("ten rows a minute, then one that counts the rest; the log has them all", async () => {
    const audit = make();
    for (let i = 0; i < 250; i++) fail(audit, i);
    audit({ area: "auth", action: "sign-in", target: "password", result: "ok" }, WHO); // never left out
    await audit.settled();
    expect(lines).toHaveLength(251);
    expect(rows).toHaveLength(11);
    await vi.advanceTimersByTimeAsync(60_000);
    await audit.settled();
    expect(rows).toHaveLength(12);
    expect(rows[11]).toEqual({ at: new Date("2026-12-24T08:01:00Z"), actor: null, action: "auth.sign-in", target: "240 more failed sign-ins", result: "left-out", address: null });
  });
  it("a flood that goes on for a day stays small, and none is lost from the count", async () => {
    const audit = make();
    let total = 0;
    for (let s = 0; s < 86_400; s += 5) {
      fail(audit, ++total);
      await vi.advanceTimersByTimeAsync(5_000);
    }
    await vi.advanceTimersByTimeAsync(3_600_000);
    await audit.settled();
    expect(rows.length).toBeLessThan(400);
    const leftOut = rows.filter((r) => r.result === "left-out").reduce((n, r) => n + parseInt(r.target!), 0);
    expect(leftOut + rows.filter((r) => r.result !== "left-out").length).toBe(total);
  });
  it("a quiet time later the window is a minute again", async () => {
    const audit = make();
    for (let i = 0; i < 30; i++) fail(audit);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    fail(audit);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    rows = [];
    for (let i = 0; i < 30; i++) fail(audit);
    await vi.advanceTimersByTimeAsync(60_000);
    await audit.settled();
    expect(rows).toHaveLength(11);
  });
});

it("old entries go after the days that are set, looked at once an hour", async () => {
  const audit = make();
  for (let m = 0; m < 150; m += 10) {
    audit({ area: "x" }, WHO);
    await audit.settled();
    await vi.advanceTimersByTimeAsync(600_000);
  }
  expect(pruned).toHaveLength(3);
  expect(pruned[0]).toEqual(new Date("2025-12-24T08:00:00Z"));
});
