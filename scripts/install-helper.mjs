#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Node side of scripts/install.sh — things bash can't do safely:
//              talk to Postgres and bcrypt the admin password. Secrets come
//              from the environment (DATABASE_URL) or a 0600 file, never from
//              argv, and are never printed.
// Modified:    2026-09-28
// Usage:       DATABASE_URL=… node scripts/install-helper.mjs <command> [args]
//   db-check                     → "ok" | exits 2 with a one-line reason
//   tables                       → missing PiDeck tables, space-separated ("" = all present)
//   admin-state <pwfile>         → missing | default | matches | custom
//   set-admin <pwfile> [--force] → set | unchanged-custom   (without --force only
//                                   replaces a missing admin or the seeded "admin")
//   strength <pwfile>            → ok | the first failed rule (same rules as the UI)
//   login-body <pwfile> <out>    → writes {"password":…} to <out> with mode 0600
//   db-dump <out>                → pg_dump -Fc of DATABASE_URL into <out> (mode 0600);
//                                   the password goes to pg_dump in PGPASSWORD, never argv
//   db-restore <dump>            → pg_restore --clean of such a dump into DATABASE_URL, same way
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const DEFAULT_ADMIN_PASSWORD = "admin"; // what server/storage.ts seeds
const TABLES = ["users", "historical_metrics"];

const readSecret = (file) => {
  if (!file) fail("missing password file argument");
  const st = fs.statSync(file);
  if (st.mode & 0o077) fail(`${file} must not be readable by group/others (chmod 600)`);
  const value = fs.readFileSync(file, "utf8").replace(/\r?\n$/, "");
  if (!value) fail(`${file} is empty`);
  return value;
};

function fail(msg, code = 2) {
  process.stderr.write(`install-helper: ${msg}\n`);
  process.exit(code);
}

async function withDb(fn) {
  if (!process.env.DATABASE_URL) fail("DATABASE_URL is not set");
  const { Client } = require("pg");
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 8000 });
  try {
    await client.connect();
  } catch (e) {
    fail(`cannot connect to the database: ${String(e.message).replace(/postgres(ql)?:\/\/[^@\s]*@/g, "postgres://***@")}`);
  }
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

function strengthProblem(pw) {
  // Mirrors AuthService.validatePasswordStrength so the UI accepts it later.
  if (pw.length < 8) return "at least 8 characters";
  if (!/[a-z]/.test(pw)) return "a lowercase letter";
  if (!/[A-Z]/.test(pw)) return "an uppercase letter";
  if (!/[0-9]/.test(pw)) return "a number";
  if (!/[^a-zA-Z0-9]/.test(pw)) return "a special character";
  return null;
}

async function adminState(client, pw) {
  const bcrypt = require("bcrypt");
  const { rows } = await client.query("SELECT password_hash FROM users WHERE username = 'admin'");
  if (!rows.length) return "missing";
  if (await bcrypt.compare(DEFAULT_ADMIN_PASSWORD, rows[0].password_hash)) return "default";
  if (pw && (await bcrypt.compare(pw, rows[0].password_hash))) return "matches";
  return "custom";
}

export async function setAdminPassword(client, pw, { force = false } = {}) {
  const state = await adminState(client, pw);
  if (state === "matches") return "unchanged";
  if (state === "custom" && !force) return "unchanged-custom";
  const hash = await require("bcrypt").hash(pw, 10);
  await client.query(
    `INSERT INTO users (username, password_hash, last_password_change, failed_login_attempts, account_locked_until)
     VALUES ('admin', $1, now(), 0, NULL)
     ON CONFLICT (username) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, last_password_change = now(),
           failed_login_attempts = 0, account_locked_until = NULL`,
    [hash],
  );
  const { rows: sessionTable } = await client.query(
    "SELECT to_regclass('public.user_sessions') AS tbl",
  );
  if (sessionTable[0]?.tbl) {
    await client.query("DELETE FROM user_sessions");
  }
  return "set";
}

// Query parameters of DATABASE_URL → libpq environment variables.
const PG_PARAMS = {
  host: "PGHOST", port: "PGPORT", options: "PGOPTIONS", application_name: "PGAPPNAME", connect_timeout: "PGCONNECT_TIMEOUT",
  sslmode: "PGSSLMODE", sslrootcert: "PGSSLROOTCERT", sslcert: "PGSSLCERT", sslkey: "PGSSLKEY", sslcrl: "PGSSLCRL",
  channel_binding: "PGCHANNELBINDING", target_session_attrs: "PGTARGETSESSIONATTRS",
};

/**
 * DATABASE_URL as PG* variables for pg_dump and pg_restore, TLS settings
 * included (dropping them would fall back to an unverified or plain connection).
 * Throws on a TLS setting that has no counterpart.
 */
export function pgEnv(databaseUrl, base = process.env) {
  const u = new URL(databaseUrl);
  const env = {
    ...base,
    PGHOST: u.hostname.replace(/^\[|\]$/g, "") || "localhost",
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")),
  };
  delete env.DATABASE_URL;
  for (const [key, value] of u.searchParams) {
    if (key === "ssl") env.PGSSLMODE ??= /^(true|1)$/.test(value) ? "require" : "disable";
    else if (key === "sslmode") env.PGSSLMODE = value === "no-verify" ? "require" : value; // no-verify exists in node-postgres only
    else if (PG_PARAMS[key]) env[PG_PARAMS[key]] = value;
    else if (/^(ssl|gss|channel|require)/.test(key)) throw new Error(`DATABASE_URL parameter "${key}" cannot be passed to the PostgreSQL tools`);
  }
  return env;
}

function runPgTool(tool, args, env) {
  const r = spawnSync(tool, args, { env, stdio: ["ignore", "inherit", "pipe"] });
  if (r.error) fail(`${tool}: ${r.error.message} (install postgresql-client)`);
  if (r.status !== 0) fail(`${tool} failed: ${String(r.stderr).trim().split("\n").pop()}`);
}

function toolEnv() {
  if (!process.env.DATABASE_URL) fail("DATABASE_URL is not set");
  try {
    return pgEnv(process.env.DATABASE_URL);
  } catch (e) {
    return fail(e instanceof TypeError ? "DATABASE_URL is not a valid URL" : e.message);
  }
}

async function main() {
const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "db-check":
    await withDb(async (c) => c.query("SELECT 1"));
    console.log("ok");
    break;
  case "tables": {
    const missing = await withDb(async (c) => {
      const { rows } = await c.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
      const have = new Set(rows.map((r) => r.tablename));
      return TABLES.filter((t) => !have.has(t));
    });
    console.log(missing.join(" "));
    break;
  }
  case "admin-state": {
    const pw = fs.existsSync(args[0] ?? "") ? readSecret(args[0]) : "";
    console.log(await withDb((c) => adminState(c, pw)));
    break;
  }
  case "set-admin": {
    const pw = readSecret(args[0]);
    const force = args.includes("--force");
    const problem = strengthProblem(pw);
    if (problem) fail(`password needs ${problem}`);
    const result = await withDb((c) => setAdminPassword(c, pw, { force }));
    console.log(result);
    break;
  }
  case "strength": {
    console.log(strengthProblem(readSecret(args[0])) ?? "ok");
    break;
  }
  case "login-body": {
    const [pwFile, out] = args;
    if (!out) fail("usage: login-body <pwfile> <out>");
    fs.writeFileSync(out, JSON.stringify({ password: readSecret(pwFile) }), { mode: 0o600 });
    fs.chmodSync(out, 0o600);
    break;
  }
  case "db-dump": {
    const out = args[0];
    if (!out) fail("usage: db-dump <out>");
    const env = toolEnv();
    const fd = fs.openSync(out, "w", 0o600);
    fs.closeSync(fd);
    runPgTool("pg_dump", ["-Fc", "--no-owner", "-f", out], env);
    fs.chmodSync(out, 0o600);
    console.log(`${fs.statSync(out).size}`);
    break;
  }
  case "db-restore": {
    const [dump] = args;
    if (!dump || !fs.existsSync(dump)) fail("usage: db-restore <dump file>");
    const env = toolEnv();
    // A database name with "=" or "://" would be read as a connection string.
    if (/=|:\/\//.test(env.PGDATABASE)) fail("unsupported database name");
    runPgTool("pg_restore", ["--clean", "--if-exists", "--no-owner", "--dbname", env.PGDATABASE, dump], env);
    console.log("restored");
    break;
  }
  default:
    fail(`unknown command "${cmd ?? ""}"`, 64);
}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
