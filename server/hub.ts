// server/hub.ts — the full PiDeck (UI, login, DB, sampler); loaded by
// server/index.ts unless PIDECK_MODE=agent. SPA public, /api protected.
import "./env";
import path from "path";
import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import cors from "cors";
import { fileURLToPath } from "url";

// Your existing helpers (unchanged)
import { registerRoutes } from "./routes";
import { openApiValidateMiddleware, openApiValidationEnabled } from "./openapi-validate";
import { serveStatic, log } from "./static";
import { startSampler } from "./services/sampler";
import { initializeStorage, pool } from "./storage";
import { hubRuntime } from "./runtime";
import { checkSchema, schemaReady, schemaState } from "./db-schema";
import { installCsp, installSecurityHeaders } from "./security";
import { createErrorHandler } from "./middleware/errorHandler";
import { keepPeerAddress } from "./middleware/audit-actor";
import { throttleTouch } from "./session-touch";
import { cookieSecure, corsOrigins, hubBind, insecureHttp, resolveSessionSecret, trustProxy } from "./config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ---------- config ----------
const PORT = Number(process.env.PORT || 5006);
const BIND = hubBind();
if (typeof BIND !== "string") throw new Error(BIND.error);
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const SESSION_SECRET = resolveSessionSecret();
const SESSION_COOKIE_DOMAIN =
  process.env.SESSION_COOKIE_DOMAIN || process.env.COOKIE_DOMAIN || undefined;
const TRUST_PROXY = trustProxy();

// ---------- app ----------
const app = express();
const PgStore = connectPgSimple(session);

// Behind Cloudflare/Nginx (needed for secure cookies & proto detection)
app.set("trust proxy", TRUST_PROXY);

// Parsers & hardening
app.disable("x-powered-by");
// No ETag anywhere on the hub (S4): /api is no-store and must never answer 304s,
// and the hashed /assets are immutable — a validator only adds bytes.
app.disable("etag");
// HSTS, nosniff, Referrer-Policy, frame options, … (PD-12). HSTS only when the
// session cookie is Secure too, i.e. production over HTTPS.
installSecurityHeaders(app, { https: cookieSecure() });
app.use(express.json()); // JSON only: no form posts (a cross-site form can't send JSON)

// E2E-only: validate every JSON response against the OpenAPI registry.
if (openApiValidationEnabled()) app.use(openApiValidateMiddleware());

// ---------- sessions ----------
// Only /api uses req.session: mounted there, the page, its assets and
// /healthz cost no database query. Touches are throttled (session-touch.ts).
app.use(
  "/api",
  session({
    name: "pideck.sid",
    secret: SESSION_SECRET,
    store: throttleTouch(new PgStore({
      pool,
      createTableIfMissing: true,
      tableName: "user_sessions",
      ttl: 24 * 60 * 60,
      pruneSessionInterval: 15 * 60,
    })),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    // Inherit app.get("trust proxy") so TRUST_PROXY=false is respected (AUTHN-006).
    cookie: {
      httpOnly: true,
      // Secure in production; PIDECK_INSECURE_HTTP=1 lets a plain-HTTP LAN install log in.
      secure: cookieSecure(),
      // Strict: never sent on requests another site starts. The SPA shell is
      // public and its own /api calls are same-site, so links into PiDeck still work.
      sameSite: "strict",
      maxAge: 24 * 60 * 60 * 1000, // 1 day
      path: "/",
      ...(SESSION_COOKIE_DOMAIN ? { domain: SESSION_COOKIE_DOMAIN } : {}),
    },
  }),
);

// ---------- CORS ----------
// Same-origin by default (no CORS headers); PIDECK_CORS_ORIGIN lists extra origins.
const CORS_ORIGINS = corsOrigins();
if (CORS_ORIGINS) app.use(cors({ origin: CORS_ORIGINS, credentials: true }));
if (IS_PRODUCTION && insecureHttp()) {
  console.warn("[security] PIDECK_INSECURE_HTTP=1: session cookie is sent over plain HTTP. Use only on a trusted LAN.");
}

// ---------- STATIC & SPA: PUBLIC (no auth) ----------
// Resolve next to the running bundle (dist/index.js → dist/public), same as
// serveStatic() in ./vite, so an alternate build dir serves its own assets.
// One static mount (PD-13): hashed /assets for a year, HTML no-cache. Dev
// serves the client through Vite instead (below).
const staticDir = path.resolve(__dirname, "public");
const SERVE_BUILD = app.get("env") !== "development";
if (IS_PRODUCTION) installCsp(app, staticDir); // before static so index.html gets the header
if (SERVE_BUILD) serveStatic(app, staticDir);

// Health is public
app.get("/healthz", (_req, res) => res.sendStatus(204));

// ---------- AUTH ENDPOINTS (public) ----------
// Auth endpoints are handled by the routes system in server/routes.ts
// The routes system provides DB-backed authentication with proper session management

// ---------- API protection ----------
// API protection is now handled by the routes system in server/routes.ts
// The routes system provides proper authentication and authorization

// ---------- Mount real API routes ----------
(async () => {
  // Schema migrations are applied by `npm run db:migrate` (the installer runs
  // it), never here. With work pending: log, keep serving, banner, re-check
  // every minute; the sampler skips its writes until then (no crash loop).
  await checkSchema(pool);
  if (!schemaReady() && !schemaState().error) {
    const recheck = setInterval(() => void checkSchema(pool).then(() => schemaReady() && clearInterval(recheck)), 60_000);
    recheck.unref();
  }
  try {
    await initializeStorage();
  } catch (error) {
    // Unreachable database: fail as before. Unmigrated schema: keep serving.
    if (schemaReady() || schemaState().error) throw error;
    console.error("[bootstrap] storage init failed because the schema isn't migrated yet:", (error as Error).message);
  }

  // History rows + temperature alerts every 60s (off with PIDECK_SAMPLER=off).
  const sampler = startSampler();

  // Register your API routes (includes auth endpoints and protected routes)
  const server = await registerRoutes(app);
  keepPeerAddress(server);

  // Unknown API path: JSON 404, never the HTML page (PD-14). Anonymous
  // callers were already answered 401 by the first protected router.
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found" });
  });

  if (SERVE_BUILD) {
    // ---------- SPA fallback (public): client-side routes get index.html ----------
    app.get("/{*splat}", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(staticDir, "index.html"));
    });
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(app, server);
  }

  // ---------- Error handler ----------
  app.use(createErrorHandler());

  server.listen({ port: PORT, host: BIND }, () => log(`serving on ${BIND}:${PORT}`));

  // Graceful stop for pm2 reload / Ctrl-C: stop sampling, stop accepting
  // connections, end the live streams (they would hold server.close() until
  // the forced exit on every restart), exit. Keep-alive connections can hold server.close(), so
  // exit anyway after 1.5s (pm2's kill_timeout default is 1.6s).
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      log(`${signal} received, shutting down`);
      sampler?.stop();
      hubRuntime().live?.shutdown();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    });
  }
})().catch((error) => {
  console.error("[bootstrap] Failed to start PiDeck:", error);
  process.exit(1);
});
