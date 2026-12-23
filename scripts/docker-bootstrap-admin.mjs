#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: First-boot admin bootstrap for the PiDeck container. If no `admin`
//              row exists in `users`, generates a random password, stores its
//              bcrypt hash in PostgreSQL, and prints the plaintext ONCE to stdout
//              (never written to disk). Idempotent on subsequent boots.
import crypto from "node:crypto";
import bcrypt from "bcrypt";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[pideck-entrypoint] DATABASE_URL is required");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const existing = await client.query("SELECT id FROM users WHERE username = $1 LIMIT 1", ["admin"]);
  if (existing.rowCount && existing.rowCount > 0) {
    process.exit(0);
  }
  const password = crypto.randomBytes(18).toString("base64url");
  const hash = await bcrypt.hash(password, 12);
  const inserted = await client.query(
    "INSERT INTO users (username, password_hash) VALUES ($1, $2) ON CONFLICT (username) DO NOTHING RETURNING id",
    ["admin", hash],
  );
  if (inserted.rowCount && inserted.rowCount > 0) {
    console.log("========================================================================");
    console.log("[pideck-entrypoint] First boot: created initial admin account.");
    // "password: <value>" is the form PiDeck's own log redaction hides (server/services/agent-logs/redact.ts).
    console.log(`[pideck-entrypoint] Initial admin password: ${password}`);
    console.log("[pideck-entrypoint] It is printed once, but stays in this container's log until the container is recreated.");
    console.log("[pideck-entrypoint] Sign in and change it under Settings -> Change Password.");
    console.log("========================================================================");
  }
} finally {
  await client.end();
}
