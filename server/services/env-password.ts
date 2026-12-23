// Bootstrap / no-DB admin password from APP_PASSWORD or APP_PASSWORD_FILE.
// Checked before the DB hash. Failed attempts count against the caller's
// address only (services/login-lockout.ts).
import crypto from "crypto";
import fs from "fs";

export function expectedEnvPassword(env: NodeJS.ProcessEnv = process.env): string {
  const direct = (env.APP_PASSWORD || "").trim();
  if (direct) return direct;
  if (!env.APP_PASSWORD_FILE) return "";
  try {
    return fs.readFileSync(env.APP_PASSWORD_FILE, "utf8").trim();
  } catch {
    return ""; // unreadable file = no env password configured
  }
}

/**
 * Marks a session opened with the environment password, so changing that
 * password ends it. Keyed: the session table must not hold anything a guess
 * could be checked against.
 */
export function envPasswordMarker(env: NodeJS.ProcessEnv = process.env): string {
  return crypto.createHmac("sha256", env.SESSION_SECRET || "").update(`app-password:${expectedEnvPassword(env)}`).digest("base64url");
}

export function envPasswordMatches(supplied: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const expected = expectedEnvPassword(env);
  if (!expected) return false;
  // Hash both sides so timingSafeEqual gets equal-length buffers.
  const a = crypto.createHash("sha256").update((supplied || "").trim()).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
