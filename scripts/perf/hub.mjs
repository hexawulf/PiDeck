#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: Throwaway hub for the perf harness (scripts/perf/run-all.mjs):
//              recreates a scratch `pideck_perf` database from PIDECK_TEST_PG_URL,
//              migrates it, seeds a few history rows for the local host, then serves
//              the PRODUCTION build (dist/) on PERF_PORT (default 5127) with a
//              throwaway admin password in PERF_PASSWORD_FILE (default .e2e/perf-password).
//              PIDECK_SAMPLER=off, PIDECK_DISABLE_SYSTEM_UPDATE=1: no background writes.
//              Stop with stopHub() (SIGTERM to the child PID). Never touches prod.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const PERF_PORT = Number(process.env.PERF_PORT || 5127);
export const PERF_DB_NAME = process.env.PERF_DB_NAME || "pideck_perf";

/** Recreate the scratch database and run the migrations. Returns its URL. */
export async function prepareDatabase(adminUrl, dbName = PERF_DB_NAME) {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${dbName}`);
  await client.end();
  const dbUrl = new URL(adminUrl);
  dbUrl.pathname = `/${dbName}`;
  await runLogged(["node", "scripts/migrate.mjs"], { DATABASE_URL: dbUrl.toString() });
  // Seed recent history rows for the local host so /dashboard charts render
  // (same idea as scripts/e2e-server.sh; the sampler is off in the harness).
  const seed = new pg.Client({ connectionString: dbUrl.toString() });
  await seed.connect();
  const now = Date.now();
  for (let i = 5; i >= 1; i--) {
    const ts = new Date(now - i * 60_000).toISOString().replace("Z", "");
    await seed.query(
      "INSERT INTO historical_metrics (timestamp, cpu_usage, memory_usage, temperature, disk_read_speed, disk_write_speed, network_rx, network_tx, host_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [ts, 18 + i * 2, 42 + i, 48 + i, 120 + i * 25, 80 + i * 15, 240 + i * 40, 110 + i * 20, "local"],
    );
  }
  await seed.end();
  return dbUrl.toString();
}

function runLogged(cmd, env, logFile = process.env.PERF_LOG) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd[0], cmd.slice(1), { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => out.push(d));
    child.on("error", reject);
    child.on("close", (code) => {
      const text = Buffer.concat(out).toString("utf8");
      if (logFile) fs.appendFileSync(logFile, `\n$ ${cmd.join(" ")}\n${text}\nexit=${code}\n`);
      if (code === 0) resolve(text);
      else reject(new Error(`${cmd.join(" ")} exited ${code}:\n${text.slice(-2000)}`));
    });
  });
}

/**
 * Serve dist/ as a hub. Returns { port, passwordFile, stop }.
 * stop() SIGTERMs exactly the child PID spawned here.
 */
export async function startHub({
  port = PERF_PORT,
  dbUrl,
  passwordFile = path.join(ROOT, ".e2e/perf-password"),
  extraEnv = {},
  logFile = process.env.PERF_LOG,
}) {
  if (!fs.existsSync(path.join(ROOT, "dist/index.js")) || !fs.existsSync(path.join(ROOT, "dist/public/index.html"))) {
    throw new Error("dist/ is missing — run `npm run build` first (the harness measures a production build)");
  }
  fs.mkdirSync(path.dirname(passwordFile), { recursive: true });
  if (!fs.existsSync(passwordFile) || fs.readFileSync(passwordFile, "utf8").trim() === "") {
    fs.writeFileSync(passwordFile, `${randomBytes(24).toString("base64")}\n`, { mode: 0o600 });
  }
  const logsDir = fs.mkdtempSync(path.join(os.tmpdir(), "pd4-perf-logs-"));
  const env = {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    DATABASE_URL: dbUrl,
    SESSION_SECRET: "perf-session-secret-test-only-0123456789abcdef",
    APP_PASSWORD: "",
    APP_PASSWORD_FILE: passwordFile,
    PIDECK_SAMPLER: "off",
    PIDECK_DISABLE_SYSTEM_UPDATE: "1",
    PIDECK_LOGS_DIR: logsDir,
    PIDECK_HOSTS: "",
    CSP_ENFORCE: "true",
    PIDECK_OPENAPI_VALIDATE: "1",
    ...extraEnv,
  };
  const child = spawn(process.execPath, ["dist/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  const chunks = [];
  child.stdout.on("data", (d) => chunks.push(d));
  child.stderr.on("data", (d) => chunks.push(d));
  const baseURL = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`hub exited early (${child.exitCode}):\n${Buffer.concat(chunks).toString("utf8").slice(-2000)}`);
    }
    try {
      const res = await fetch(`${baseURL}/healthz`);
      if (res.status === 204) break;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`hub did not answer /healthz within 60 s:\n${Buffer.concat(chunks).toString("utf8").slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  if (logFile) {
    fs.writeFileSync(logFile, "");
    const pipe = (d) => fs.appendFileSync(logFile, d);
    child.stdout.on("data", pipe);
    child.stderr.on("data", pipe);
  }
  return {
    port,
    baseURL,
    passwordFile,
    child,
    async stop() {
      if (child.exitCode !== null) return;
      // Only ever signal the PID we spawned, whose cwd is this clone.
      const cwd = fs.readlinkSync(`/proc/${child.pid}/cwd`);
      if (cwd !== ROOT) throw new Error(`refusing to stop pid ${child.pid}: cwd ${cwd} != ${ROOT}`);
      child.kill("SIGTERM");
      await new Promise((r) => child.once("close", r));
    },
  };
}
