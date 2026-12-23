import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import bcrypt from "bcrypt";
// @ts-expect-error ESM script without .d.ts declarations
import { pgEnv, setAdminPassword } from "../../scripts/install-helper.mjs";

describe("install-helper setAdminPassword (AUTHN-001)", () => {
  it("invalidates active user_sessions rows when user_sessions table exists", async () => {
    const defaultHash = await bcrypt.hash("admin", 4);
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("SELECT password_hash FROM users")) {
          return { rows: [{ password_hash: defaultHash }] };
        }
        if (sql.includes("to_regclass('public.user_sessions')")) {
          return { rows: [{ tbl: "user_sessions" }] };
        }
        return { rows: [] };
      }),
    };

    const result = await setAdminPassword(client, "NewStrongPass!9", { force: true });
    expect(result).toBe("set");
    expect(queries.some((q) => q.includes("INSERT INTO users"))).toBe(true);
    expect(queries.some((q) => q.includes("DELETE FROM user_sessions"))).toBe(true);
  });

  it("skips DELETE FROM user_sessions when user_sessions table does not exist", async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("SELECT password_hash FROM users")) {
          return { rows: [] };
        }
        if (sql.includes("to_regclass('public.user_sessions')")) {
          return { rows: [{ tbl: null }] };
        }
        return { rows: [] };
      }),
    };

    const result = await setAdminPassword(client, "NewStrongPass!9");
    expect(result).toBe("set");
    expect(queries.some((q) => q.includes("INSERT INTO users"))).toBe(true);
    expect(queries.some((q) => q.includes("DELETE FROM user_sessions"))).toBe(false);
  });

  it("does not clear user_sessions when custom password is unchanged without force", async () => {
    const customHash = await bcrypt.hash("ExistingPass!9", 4);
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("SELECT password_hash FROM users")) {
          return { rows: [{ password_hash: customHash }] };
        }
        return { rows: [] };
      }),
    };

    const result = await setAdminPassword(client, "NewStrongPass!9", { force: false });
    expect(result).toBe("unchanged-custom");
    expect(queries.some((q) => q.includes("DELETE FROM user_sessions"))).toBe(false);
  });
});

describe("install-helper: PostgreSQL tools (INFRA-001, GAP-001)", () => {
  it("keeps the TLS settings of DATABASE_URL", () => {
    const env = pgEnv("postgres://u:p%40ss@db.example.org:5433/pideck?sslmode=verify-full&sslrootcert=/etc/ca.pem&channel_binding=require", { DATABASE_URL: "x", LANG: "C" });
    expect(env).toEqual({
      LANG: "C", PGHOST: "db.example.org", PGPORT: "5433", PGUSER: "u", PGPASSWORD: "p@ss", PGDATABASE: "pideck",
      PGSSLMODE: "verify-full", PGSSLROOTCERT: "/etc/ca.pem", PGCHANNELBINDING: "require",
    });
    expect(pgEnv("postgres://u@h/d?sslmode=no-verify", {}).PGSSLMODE).toBe("require");
    expect(pgEnv("postgres://u@h/d?ssl=true&max=5", {})).toMatchObject({ PGSSLMODE: "require" });
    expect(() => pgEnv("postgres://u@h/d?sslnegotiation=direct", {})).toThrow(/sslnegotiation/);
  });

  it("db-dump and db-restore pass the password in the environment, never in argv", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-helper-"));
    try {
      for (const tool of ["pg_dump", "pg_restore"]) {
        fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\necho "${tool} $* | $PGSSLMODE $PGPASSWORD" >> "${dir}/calls"\n`, { mode: 0o755 });
      }
      const dump = path.join(dir, "x.dump");
      const helper = (cmd: string) => spawnSync(process.execPath, ["scripts/install-helper.mjs", cmd, dump], {
        encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, DATABASE_URL: "postgres://u:s3cret@h/pideck?sslmode=verify-full" },
      });
      expect(helper("db-dump").status).toBe(0);
      expect(fs.statSync(dump).mode & 0o777).toBe(0o600);
      expect(helper("db-restore").stdout.trim()).toBe("restored");
      expect(fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n")).toEqual([
        `pg_dump -Fc --no-owner -f ${dump} | verify-full s3cret`,
        `pg_restore --clean --if-exists --no-owner --dbname pideck ${dump} | verify-full s3cret`,
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
