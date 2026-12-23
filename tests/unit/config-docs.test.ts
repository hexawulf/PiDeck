// tests/unit/config-docs.test.ts — drift + equivalence tests for the one env
// schema (server/config-schema.ts): the generated .env.example / docs/CONFIG.md
// must match the schema byte-for-byte, the schema must cover every variable
// server/config.ts reads, and the schema must accept exactly what the readers
// in server/config.ts accept. Negative control for the drift test: edit a
// generated file by hand and this file fails (see the run's *-fail.log evidence).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENV_VARS,
  envSchema,
  formatStartupEnvIssues,
  renderConfigMd,
  renderEnvExample,
  validateEnv,
} from "../../server/config-schema";
import {
  agentConfig,
  agentFixtureHost,
  corsOrigins,
  diskMount,
  hubBind,
  intSetting,
  parseHostLogs,
  parseHosts,
  resolveSessionSecret,
} from "../../server/config";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("generated config docs (drift)", () => {
  it(".env.example is byte-identical to the schema output", () => {
    expect(readFileSync(join(root, ".env.example"), "utf8")).toBe(renderEnvExample());
  });
  it("docs/CONFIG.md is byte-identical to the schema output", () => {
    expect(readFileSync(join(root, "docs", "CONFIG.md"), "utf8")).toBe(renderConfigMd());
  });
  it(".env.example contains placeholders only — never a real value", () => {
    const text = readFileSync(join(root, ".env.example"), "utf8");
    for (const line of text.split("\n")) {
      if (!/^[A-Z][A-Z0-9_]*=/.test(line)) continue; // only KEY= lines carry values
      expect(line).not.toMatch(/192\.168\./);
      expect(line).not.toMatch(/10\.77\./);
      expect(line).not.toMatch(/\/home\/(?!you\/|pideck\/|pi\/|op\/|user\/|demo\/|runner\/|ubuntu\/)[a-z0-9_-]+\//);
      expect(line).not.toMatch(/[A-Za-z0-9._%+-]+@(?!example\.(com|org|net)|0xwulf\.dev)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    }
    // the secret placeholders stay placeholders
    expect(text).toMatch(/SESSION_SECRET=CHANGE_ME/);
    expect(text).toMatch(/DATABASE_URL=postgresql:\/\/pideck:CHANGE_ME@/);
  });
  it("the schema covers every env variable server/config.ts reads", () => {
    const src = readFileSync(join(root, "server", "config.ts"), "utf8");
    const names = new Set<string>();
    for (const m of src.matchAll(/(?:process\.env|env)\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1]);
    // dynamic per-host keys (hostTokenKey / hostTimeoutKey) are covered by patterns
    expect(ENV_VARS.some((v) => v.pattern?.test("PIDECK_HOST_TOKEN_MY_PI"))).toBe(true);
    expect(ENV_VARS.some((v) => v.pattern?.test("PIDECK_HOST_TIMEOUT_MY_PI"))).toBe(true);
    for (const name of names) {
      const covered = ENV_VARS.some((v) => v.name === name || v.pattern?.test(name));
      expect(covered, `server/config.ts reads ${name}, but envSchema does not cover it`).toBe(true);
    }
  });
  it("envSchema is a loose object over every documented variable", () => {
    const shape = (envSchema as unknown as { _def: { shape?: Record<string, unknown> } })._def.shape ?? {};
    for (const v of ENV_VARS) if (!v.pattern) expect(shape[v.name], `missing field ${v.name}`).toBeDefined();
    expect(envSchema.safeParse({ SOME_UNKNOWN_VAR: "x", PIDECK_MODE: "agent" }).success).toBe(true);
  });
});

describe("startup validation lists every invalid variable at once", () => {
  it("agent mode with three bad variables reports all three as errors", () => {
    const issues = validateEnv({
      PIDECK_MODE: "agent",
      PIDECK_AGENT_TOKEN_SHA256: "not-a-hash",
      PIDECK_AGENT_PORT: "0",
      PIDECK_AGENT_BIND: "not an ip!!",
    });
    const errors = issues.filter((i) => i.severity === "error");
    expect(errors.map((i) => i.name).sort()).toEqual(["PIDECK_AGENT_BIND", "PIDECK_AGENT_PORT", "PIDECK_AGENT_TOKEN_SHA256"]);
    const block = formatStartupEnvIssues(errors);
    for (const name of ["PIDECK_AGENT_BIND", "PIDECK_AGENT_PORT", "PIDECK_AGENT_TOKEN_SHA256"]) {
      expect(block).toContain(name);
    }
  });
  it("hub mode does not turn agent-only variables into startup errors", () => {
    const issues = validateEnv({ PIDECK_AGENT_TOKEN_SHA256: "bad" });
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("warn");
  });
  it("clean environments produce no issues", () => {
    expect(validateEnv({})).toEqual([]);
    expect(validateEnv({ PIDECK_MODE: "agent", PIDECK_AGENT_TOKEN_SHA256: "a".repeat(64) })).toEqual([]);
  });
});

describe("schema accepts exactly what the readers accept (equivalence)", () => {
  const samples = [undefined, "", "0", "1", "5", "abc", "100", "101", "65536", " 7 ", "-3"];
  const intVars: [string, number, number, number][] = [
    ["PIDECK_DB_POOL_MAX", 10, 1, 100],
    ["PIDECK_HISTORY_HOURS", 24, 1, 168],
    ["PIDECK_ROLLUP_DAYS", 90, 1, 365],
    ["PIDECK_ALERT_DAYS", 365, 1, 3650],
    ["PIDECK_AUDIT_DAYS", 365, 1, 3650],
    ["PIDECK_OFFLINE_ALERT_MINUTES", 5, 1, 1440],
    ["PIDECK_SERVICE_ALERT_MINUTES", 3, 1, 1440],
  ];
  for (const [key, def, min, max] of intVars) {
    it(`${key}: schema issue ⟺ reader warns`, () => {
      const doc = ENV_VARS.find((v) => v.name === key)!;
      for (const raw of samples) {
        const schemaIssue = doc.validate!(raw, {});
        let warned = false;
        const value = intSetting({ [key]: raw }, key, def, min, max, () => { warned = true; });
        expect(schemaIssue !== null, `raw=${JSON.stringify(raw)}`).toBe(warned);
        if (raw === undefined || raw.trim() === "") expect(value).toBe(def);
      }
    });
  }
  it("PIDECK_AGENT_PORT / PIDECK_AGENT_BIND / PIDECK_BIND: schema ⟺ reader error", () => {
    const portDoc = ENV_VARS.find((v) => v.name === "PIDECK_AGENT_PORT")!;
    const bindDocs = {
      PIDECK_AGENT_BIND: ENV_VARS.find((v) => v.name === "PIDECK_AGENT_BIND")!,
      PIDECK_BIND: ENV_VARS.find((v) => v.name === "PIDECK_BIND")!,
    };
    for (const raw of [undefined, "", "5016", "0", "70000", "abc", "127.0.0.1", "0.0.0.0", "localhost", "::1", "bad host"]) {
      const cfg = agentConfig({ PIDECK_AGENT_TOKEN_SHA256: "a".repeat(64), PIDECK_AGENT_PORT: raw, PIDECK_AGENT_BIND: raw });
      const portIssue = portDoc.validate!(raw, { PIDECK_MODE: "agent" });
      const bindIssue = bindDocs.PIDECK_AGENT_BIND.validate!(raw, { PIDECK_MODE: "agent" });
      expect((portIssue !== null) || (bindIssue !== null)).toBe("error" in cfg);
      const hb = hubBind({ PIDECK_BIND: raw });
      expect(bindDocs.PIDECK_BIND.validate!(raw, {}) !== null).toBe(typeof hb === "object");
    }
  });
  it("PIDECK_AGENT_TOKEN_SHA256: schema ⟺ agentConfig error", () => {
    const doc = ENV_VARS.find((v) => v.name === "PIDECK_AGENT_TOKEN_SHA256")!;
    for (const raw of [undefined, "", "abc", "A".repeat(64), "a".repeat(64), "a".repeat(63), "g".repeat(64)]) {
      const cfg = agentConfig({ PIDECK_AGENT_TOKEN_SHA256: raw });
      expect(doc.validate!(raw, { PIDECK_MODE: "agent" }) !== null).toBe("error" in cfg);
    }
  });
  it("SESSION_SECRET: schema ⟺ resolveSessionSecret throws (production only)", () => {
    const doc = ENV_VARS.find((v) => v.name === "SESSION_SECRET")!;
    const prod = { NODE_ENV: "production" };
    for (const raw of [undefined, "", "CHANGE_ME_" + "x".repeat(40), "short", "x".repeat(32), "y".repeat(64)]) {
      let threw = false;
      try { resolveSessionSecret({ ...prod, SESSION_SECRET: raw }); } catch { threw = true; }
      expect(doc.validate!(raw, prod) !== null, `raw=${JSON.stringify(raw)?.slice(0, 20)}`).toBe(threw);
      expect(doc.validate!(raw, { NODE_ENV: "test" })).toBeNull(); // outside production never an issue
    }
  });
  it("PIDECK_AGENT_FIXTURE: schema ⟺ agentFixtureHost error", () => {
    const doc = ENV_VARS.find((v) => v.name === "PIDECK_AGENT_FIXTURE")!;
    const valid = agentFixtureHost({ PIDECK_MODE: "agent", PIDECK_AGENT_FIXTURE: undefined });
    expect(valid).toBeNull();
    for (const [env, raw] of [
      [{ PIDECK_MODE: "agent" }, "nope"],
      [{}, "node-a"],
      [{ PIDECK_MODE: "agent" }, ""],
    ] as const) {
      const res = agentFixtureHost({ ...env, PIDECK_AGENT_FIXTURE: raw });
      expect(doc.validate!(raw, env) !== null).toBe(typeof res === "object" && res !== null && "error" in res);
    }
  });
  it("PIDECK_DISK_MOUNT: schema ⟺ reader warning", () => {
    const doc = ENV_VARS.find((v) => v.name === "PIDECK_DISK_MOUNT")!;
    for (const raw of [undefined, "", "/", "/volume1", "relative", "/a/../b", "/a\nb"]) {
      let warned = false;
      diskMount({ PIDECK_DISK_MOUNT: raw }, () => { warned = true; });
      expect(doc.validate!(raw, {}) !== null, `raw=${JSON.stringify(raw)}`).toBe(warned);
    }
  });
  it("PIDECK_CORS_ORIGIN: schema issue ⟺ reader drops entries", () => {
    const doc = ENV_VARS.find((v) => v.name === "PIDECK_CORS_ORIGIN")!;
    for (const raw of [undefined, "", "https://a.example.com", "https://a.example.com/, http://10.0.0.5:5006, *, javascript:alert(1)", "notaurl"]) {
      const kept = corsOrigins({ PIDECK_CORS_ORIGIN: raw });
      const entries = (raw || "").split(",").map((s) => s.trim()).filter(Boolean);
      const dropped = entries.length - (kept === false ? 0 : kept.length);
      expect(doc.validate!(raw, {}) !== null, `raw=${raw}`).toBe(dropped > 0);
    }
  });
  it("PIDECK_HOSTS / PIDECK_HOST_LOGS: schema issues ⟺ parser warnings", () => {
    const hostSamples: (NodeJS.ProcessEnv | undefined)[] = [
      undefined,
      { PIDECK_HOSTS: "bad id=http://192.0.2.10:5016" },
      { PIDECK_HOSTS: "node2=http://192.0.2.10:5016", PIDECK_HOST_TOKEN_NODE2: "short" },
      { PIDECK_HOSTS: "node2=http://192.0.2.10:5016?a=b", PIDECK_HOST_TOKEN_NODE2: "t".repeat(20) },
      { PIDECK_HOSTS: "node2=http://192.0.2.10:5016,node2=http://192.0.2.11:5016", PIDECK_HOST_TOKEN_NODE2: "t".repeat(20) },
      { PIDECK_HOSTS: "node2=http://192.0.2.10:5016", PIDECK_HOST_TOKEN_NODE2: "t".repeat(20), PIDECK_HOST_TIMEOUT_NODE2: "99" },
    ];
    for (const env of hostSamples) {
      let warns = 0;
      parseHosts(env ?? {}, () => { warns++; });
      const issues = validateEnv(env ?? {}).filter((i) => i.name === "PIDECK_HOSTS" || /^PIDECK_HOST_(TOKEN|TIMEOUT)_/.test(i.name));
      expect(issues.length > 0, JSON.stringify(env)).toBe(warns > 0);
    }
    const logSamples = [undefined, "Label=/var/log/x.log", "no-equals", "id:Lab=/rel/path", "a=/one.log,a=/two.log"];
    for (const raw of logSamples) {
      let warns = 0;
      parseHostLogs(raw, undefined, () => { warns++; });
      const issues = validateEnv({ PIDECK_HOST_LOGS: raw }).filter((i) => i.name === "PIDECK_HOST_LOGS");
      expect(issues.length > 0, `raw=${raw}`).toBe(warns > 0);
    }
  });
});
