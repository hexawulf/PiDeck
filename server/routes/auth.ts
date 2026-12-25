import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { loginSchema } from "@shared/schema";
import { AuthService } from "../services/auth";
import { clientKey, limitKey, rateLimitLogin } from "../middleware/rateLimitLogin";
import { authLogLine, loginLockout } from "../services/login-lockout";
import { checkSession } from "../session-policy";
import { envPasswordMarker, envPasswordMatches, expectedEnvPassword } from "../services/env-password";
import { cookieSecure, insecureHttp } from "../config";
import { schemaReady, schemaState } from "../db-schema";
import { adminPasswordIsDefault, pool, storage } from "../storage";
import { getFirebasePublicConfig, verifyFirebaseLogin } from "../services/firebase-auth";
import { sanitizeLogValue } from "../services/log-sanitize";
import { auditActor } from "../middleware/audit-actor";
import { audit, type AuditActor } from "../services/audit";
import type { HubRuntime } from "../runtime";

export type AuthSession = Request["session"] & {
  authenticated?: boolean;
  userId?: number;
  createdAt?: number;
  authMethod?: string;
  email?: string;
  envPassword?: string;
};

/** One line and one row per sign-in or password change. The detail (an error text) stays in the log. */
function auditAuth(action: "sign-in" | "password-change", f: Parameters<typeof authLogLine>[0], actor: AuditActor = { ip: f.ip }): void {
  const ok = f.result === "ok";
  audit({
    area: "auth", action, line: authLogLine(f), target: f.method, level: ok ? "log" : "warn",
    result: f.result.replace(/^change-/, ""), anonymous: action === "sign-in" && !ok,
  }, actor);
}

// bcrypt runs in the small thread pool that file access shares: a flood of
// sign-ins from many addresses may not take all of it.
const MAX_PASSWORD_CHECKS = 3;
let passwordChecks = 0;
/** Run a password check, or return null when too many are running. */
async function withPasswordSlot<T>(check: () => Promise<T>): Promise<T | null> {
  if (passwordChecks >= MAX_PASSWORD_CHECKS) return null;
  passwordChecks += 1;
  try {
    return await check();
  } finally {
    passwordChecks -= 1;
  }
}

/** Is this still the admin's hash? A failed lookup counts as no. */
async function passwordUnchanged(hash: string | undefined): Promise<boolean> {
  try {
    return hash !== undefined && (await storage.getUserByUsername("admin"))?.password_hash === hash;
  } catch {
    return false;
  }
}

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(1, "New password is required"),
  confirmNewPassword: z.string().min(1, "Confirm new password is required"),
}).refine((data) => data.newPassword === data.confirmNewPassword, {
  message: "New passwords do not match",
  path: ["confirmNewPassword"],
});

export interface ChangePasswordDeps {
  lockout?: Pick<typeof loginLockout, "lockedFor" | "failure" | "success">;
  validatePassword?: typeof AuthService.validatePassword;
  validatePasswordStrength?: typeof AuthService.validatePasswordStrength;
  hashPassword?: typeof AuthService.hashPassword;
  updateUser?: (user: NonNullable<Awaited<ReturnType<typeof AuthService.validatePassword>>["user"]>) => Promise<unknown>;
  markPasswordChanged?: () => void;
  deleteOtherSessions?: (keepSid: string) => Promise<{ rowCount?: number | null }>;
  /** End every open live stream: they belong to sessions that no longer exist. */
  endStreams?: () => void;
}

export function createChangePasswordHandler(deps: ChangePasswordDeps = {}) {
  const lockout = deps.lockout ?? loginLockout;
  const validatePassword = deps.validatePassword ?? AuthService.validatePassword.bind(AuthService);
  const validatePasswordStrength =
    deps.validatePasswordStrength ?? AuthService.validatePasswordStrength.bind(AuthService);
  const hashPassword = deps.hashPassword ?? AuthService.hashPassword.bind(AuthService);

  return async (req: Request, res: Response) => {
    try {
      const ip = clientKey(req);
      const lockedMs = lockout.lockedFor(limitKey(ip));
      if (lockedMs > 0) {
        auditAuth("password-change", { method: "password", result: "change-locked", ip }, auditActor(req));
        return res.status(403).json({
          message: `Too many failed attempts from this address. Please try again in about ${Math.ceil(lockedMs / 60000)} minutes.`,
        });
      }

      const parsed = passwordChangeSchema.parse(req.body);

      const validation = await validatePassword(parsed.currentPassword);
      if (!validation.isValid) {
        const nowLocked = validation.error === "invalid_password" && lockout.failure(limitKey(ip));
        auditAuth("password-change", { method: "password", result: nowLocked ? "change-bad-password-locked" : "change-bad-password", ip }, auditActor(req));
        return res.status(401).json({ message: "Current password is incorrect." });
      }
      lockout.success(limitKey(ip));

      const strengthCheck = validatePasswordStrength(parsed.newPassword);
      if (!strengthCheck.isValid) {
        auditAuth("password-change", { method: "password", result: "change-weak-password", ip }, auditActor(req));
        return res.status(400).json({ message: strengthCheck.message });
      }

      const user = validation.user;
      if (!user) {
        return res.status(500).json({ message: "User not found." });
      }

      const newHash = await hashPassword(parsed.newPassword);
      user.password_hash = newHash;
      user.last_password_change = new Date();
      if (deps.updateUser) {
        await deps.updateUser(user);
        deps.markPasswordChanged?.();
      } else {
        const { storage, markAdminPasswordChanged } = await import("../storage");
        await storage.updateUser(user);
        markAdminPasswordChanged();
      }

      const prevSession = req.session as AuthSession;
      const preserved = {
        userId: prevSession.userId ?? user.id,
        createdAt: Date.now(),
        authMethod: prevSession.authMethod,
        email: prevSession.email,
      };
      await new Promise<void>((resolve, reject) => {
        req.session.regenerate((err) => {
          if (err) return reject(err);
          const nextSession = req.session as AuthSession;
          nextSession.authenticated = true;
          nextSession.userId = preserved.userId;
          nextSession.createdAt = preserved.createdAt;
          if (preserved.authMethod) nextSession.authMethod = preserved.authMethod;
          if (preserved.email) nextSession.email = preserved.email;
          req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
        });
      });

      const { rowCount } = deps.deleteOtherSessions
        ? await deps.deleteOtherSessions(req.sessionID)
        : await pool.query("DELETE FROM user_sessions WHERE sid <> $1", [req.sessionID]);
      deps.endStreams?.();
      audit({ area: "auth", action: "password-change", target: "password", line: `[auth] password changed; ended ${rowCount ?? 0} other session(s) ip=${sanitizeLogValue(ip, 120)}` }, auditActor(req));

      res.json({ message: "Password changed successfully." });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.issues });
      }
      console.error("Change password error:", error);
      res.status(500).json({ message: "Failed to change password." });
    }
  };
}

/**
 * Registers public auth endpoints (/api/auth/login, /api/auth/firebase-login,
 * /api/auth/logout, /api/auth/me) and returns the fail-closed `requireAuth`
 * middleware for all protected mounts.
 */
export function registerAuthRoutes(app: Express, runtime: Pick<HubRuntime, "historyHours" | "rollupDays" | "live">): RequestHandler {
  app.post("/api/auth/login", rateLimitLogin, async (req, res) => {
    try {
      const { password } = loginSchema.parse(req.body);
      const ip = clientKey(req);

      const lockedMs = loginLockout.lockedFor(limitKey(ip));
      if (lockedMs > 0) {
        auditAuth("sign-in", { method: "password", result: "locked", ip });
        return res.status(403).json({
          message: `Too many failed sign-in attempts from this address. Please try again in about ${Math.ceil(lockedMs / 60000)} minutes.`,
        });
      }

      const envMatch = envPasswordMatches(password);
      const validationResult = envMatch
        ? { isValid: true, user: undefined, error: undefined }
        : await withPasswordSlot(() => AuthService.validatePassword(password));
      if (!validationResult) {
        res.setHeader("Retry-After", "2");
        return res.status(429).json({ message: "Too many sign-ins at the same time. Try again in a few seconds." });
      }

      if (!validationResult.isValid) {
        const shouldCountFailure =
          validationResult.error === "invalid_password" || expectedEnvPassword() !== "";
        const nowLocked = shouldCountFailure && loginLockout.failure(limitKey(ip));
        auditAuth("sign-in", { method: "password", result: nowLocked ? "bad-password-locked" : validationResult.error ?? "failed", ip });
        return res.status(401).json({ message: "Invalid username or password." });
      }
      loginLockout.success(limitKey(ip));

      req.session.regenerate((err) => {
        if (err) {
          console.error("Session regenerate error:", err);
          return res.status(500).json({ message: "Session regeneration failed" });
        }

        const session = req.session as AuthSession;
        session.authenticated = true;
        session.userId = validationResult.user?.id ?? 1;
        session.createdAt = Date.now();
        if (envMatch) session.envPassword = envPasswordMarker();

        const finish = async () => {
          // A password change deletes the other sessions. One that ran between
          // our check and this save missed this session: look again.
          if (!envMatch && !(await passwordUnchanged(validationResult.user?.password_hash))) {
            auditAuth("sign-in", { method: "password", result: "password-changed-meanwhile", ip });
            return req.session.destroy(() => res.status(401).json({ message: "Invalid username or password." }));
          }
          auditAuth("sign-in", { method: "password", result: "ok", ip, detail: envMatch ? "bootstrap password" : undefined }, { user: session.userId, ip });
          res.json({
            message: "Login successful",
            authenticated: true,
            userId: session.userId,
          });
        };
        req.session.save((saveErr) => {
          if (saveErr) {
            console.error("Session save error:", saveErr);
            return res.status(500).json({ message: "Session save failed" });
          }
          void finish();
        });
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.issues });
      }
      console.error("Login error:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  app.all(["/api/auth/login", "/api/auth/login/"], (_req, res) => res.sendStatus(405));

  app.post("/api/auth/firebase-login", rateLimitLogin, async (req, res) => {
    try {
      const { idToken } = z.object({ idToken: z.string().min(1) }).parse(req.body);
      let identity: Awaited<ReturnType<typeof verifyFirebaseLogin>>;
      try {
        identity = await verifyFirebaseLogin(idToken);
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : undefined;
        auditAuth("sign-in", { method: "google", result: "rejected", ip: clientKey(req), detail });
        throw error;
      }

      req.session.regenerate((err) => {
        if (err) {
          console.error("Session regenerate error:", err);
          return res.status(500).json({ message: "Session regeneration failed" });
        }

        const session = req.session as AuthSession;
        session.authenticated = true;
        session.userId = 1;
        session.createdAt = Date.now();
        session.authMethod = "google-firebase";
        session.email = identity.email;

        req.session.save((saveErr) => {
          if (saveErr) {
            console.error("Session save error:", saveErr);
            return res.status(500).json({ message: "Session save failed" });
          }
          auditAuth("sign-in", { method: "google", result: "ok", ip: clientKey(req), email: identity.email }, auditActor(req));
          res.json({
            message: "Login successful",
            authenticated: true,
            userId: 1,
            email: identity.email,
          });
        });
      });
    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input: idToken is required" });
      }
      const errObj = error as { status?: number; message?: string } | null;
      const status = typeof errObj?.status === "number" ? errObj.status : 401;
      return res.status(status).json({ message: errObj?.message || "Firebase login failed" });
    }
  });

  app.all(["/api/auth/firebase-login", "/api/auth/firebase-login/"], (_req, res) => res.sendStatus(405));

  app.all("/{*splat}", (req: Request, res: Response, next: NextFunction) => {
    const p = req.path;
    if (req.method !== "GET" && (p === "/api/auth/me" || p === "/api/auth/me/")) return res.sendStatus(405);
    return next();
  });

  const sessionStillValid = (req: Request): boolean => {
    const s = req.session as AuthSession | undefined;
    const v = checkSession(s);
    if (v.ok) return true;
    console.warn(`[auth] session ended reason=${sanitizeLogValue(v.reason, 64)}${s?.email ? ` email=${sanitizeLogValue(s.email, 120)}` : ""} ip=${sanitizeLogValue(clientKey(req), 120)}`);
    if (s) {
      s.authenticated = false;
      s.destroy?.(() => {});
    }
    return false;
  };

  app.post("/api/auth/logout", (req, res) => {
    const s = req.session as AuthSession | undefined;
    // Nothing to end and nothing to audit: anyone can send this without a session.
    if (!s?.authenticated) return res.json({ message: "Logout successful" });
    const actor = auditActor(req);
    const sid = req.sessionID;
    req.session.destroy((err) => {
      if (err) {
        console.error("Session destroy error:", err);
        audit({ area: "auth", action: "logout", result: "error", level: "warn" }, actor);
        return res.status(500).json({ message: "Logout failed" });
      }
      runtime.live?.closeSession(sid);
      audit({ area: "auth", action: "logout", result: "ok" }, actor);
      res.json({ message: "Logout successful" });
    });
  });

  app.get("/api/auth/me", (req, res) => {
    const transport = { secureCookie: cookieSecure(), insecureHttp: insecureHttp() };
    const firebase = getFirebasePublicConfig();
    const session = req.session as AuthSession | undefined;
    if (session?.authenticated && sessionStillValid(req)) {
      const maintenance = { dbMigrationsPending: schemaState().checked && !schemaReady() };
      res.json({
        authenticated: true,
        userId: session.userId,
        email: session.email,
        authMethod: session.authMethod || "password",
        transport,
        maintenance,
        defaultPassword: adminPasswordIsDefault(),
        historyHours: runtime.historyHours,
        rollupDays: runtime.rollupDays,
        firebase,
      });
    } else {
      res.json({ authenticated: false, transport, firebase });
    }
  });

  const DEFAULT_PW_ALLOWED = new Set(["/api/auth/me", "/api/auth/logout", "/api/auth/change-password"]);
  const requireAuth: RequestHandler = (req, res, next) => {
    if (!(req.session as AuthSession | undefined)?.authenticated || !sessionStillValid(req)) {
      return res.status(401).json({ message: "Authentication required" });
    }
    if (process.env.NODE_ENV === "production" && adminPasswordIsDefault()) {
      const pathOnly = (req.originalUrl || req.url || "").split("?")[0].toLowerCase().replace(/\/+$/, "");
      if (!DEFAULT_PW_ALLOWED.has(pathOnly)) {
        return res.status(403).json({
          message: "Default admin password must be changed before accessing this endpoint.",
        });
      }
    }
    next();
  };

  return requireAuth;
}
