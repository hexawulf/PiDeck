# PiDeck Agent Instructions

## Project Snapshot
- **Type**: Single full-stack web application (React 19 + Express 5 + TypeScript + Vite + Drizzle ORM + PostgreSQL 18)
- **Purpose**: Self-hosted Raspberry Pi and Linux fleet monitoring & admin dashboard
- **Structure**: `client/` (React SPA), `server/` (Express API + read-only agent), `shared/` (Drizzle schema, Zod, deterministic `demo-fleet`), `docker/` (container entrypoint)
- **Sub-guides**: [client/AGENTS.md](client/AGENTS.md), [server/AGENTS.md](server/AGENTS.md), [shared/AGENTS.md](shared/AGENTS.md)

## Setup & Quality Gate Commands

```bash
npm ci                     # Install from lockfile (Node 24 LTS; Node 22–24 supported)
npm run dev                # Dev hub at http://localhost:5006
npm run build              # Production client (Vite manifest) + server (esbuild)

# Full verification gates (run before PR/release)
npm run check              # TypeScript strict check
npm run lint               # ESLint + architectural import boundaries
npm run check:theme        # Verify --pi-* semantic tokens (no raw colors)
npm run check:leaks        # Verify zero LAN IPs, personal emails, or local home paths
npm run check:shell        # shellcheck scripts/*.sh docker/*.sh tests/install/*.sh
npm run check:bundle       # Enforce per-route gzipped JS bundle budgets
npm run test:coverage      # Vitest unit + PG DB tests with coverage floor (70/65/66/71)
npm run test:install       # Installer tests (no root, PATH stubs)
npm run test:e2e           # Full Playwright E2E suite (hub + agents + scratch PG; needs PIDECK_TEST_PG_URL)

# Database migrations (forward-only; never db:push on a real install)
npm run db:generate        # Generate migrations/NNNN_*.sql from shared/schema.ts
npm run db:migrate         # Apply pending migrations under advisory lock
```

## Security & Runtime Invariants

- **Secrets**: Never commit `.env`, API keys, tokens, or credentials. Public contact email in docs/About is `dev@0xwulf.dev`.
- **Session secret**: In production (`NODE_ENV=production`), `SESSION_SECRET` is **mandatory** (≥ 32 chars, must not start with `CHANGE_ME`); startup fails fast if missing or weak (`server/config.ts:resolveSessionSecret`).
- **Admin password**: Stored as bcrypt hash in `users`; production never auto-seeds `admin`/`admin`. Docker first-boot prints a generated one-time password to stdout (`scripts/docker-bootstrap-admin.mjs`).
- **CSRF & Cookies**: Global `requireSameOrigin()` on `/api`, `SameSite=Strict`, `HttpOnly`, `Secure` (unless `PIDECK_INSECURE_HTTP=1`), JSON-only bodies (never add `express.urlencoded`).
- **Notification Egress**: DNS-pinned SSRF guard (`server/services/notifications/egress.ts`) blocks loopback, link-local/metadata, IPv6-embedded private/loopback, and redirects; RFC1918/ULA requires `PIDECK_NOTIFY_ALLOW_PRIVATE=1`. Channel secrets must never appear in responses, logs, or diagnostic bundles.
- **Zod in browser**: Import `z` from `zod/mini`, never the classic runtime from `zod` (the classic parser compiles with `new Function`, which the CSP without `unsafe-eval` blocks). `@shared/zod` (classic, `jitless` in the browser) is server-only now: `shared/schema.ts` (drizzle-zod) and `shared/request-schemas.ts` use it; type-only `import type { z } from "zod"` is fine anywhere. `shared/api-schemas.ts` builds schemas with `zod/mini` and exports them cast to the classic `ZodType` (see `asClassic` there) so `server/openapi-contract.ts` and the OpenAPI generator stay unchanged.
- **Timezone safety**: `historical_metrics.timestamp` is zone-less UTC wall time while production DBs may use non-UTC `TimeZone` (e.g. `Asia/Taipei`). Always compute cutoffs in JS as UTC ISO strings; `historical_rollups.hour`, `alerts`, `quiet_windows`, `fleet_inventory_snapshots`, and `notification_*` use `timestamptz` written explicitly from JS.
- **Metrics**: Read `/proc` and `/sys` via `server/services/proc.ts` (respecting `PIDECK_PROC_ROOT` / `PIDECK_SYS_ROOT`); live Top Processes reads `/proc/<pid>/stat` deltas without forking `ps`.
- **Read-only agents**: `PIDECK_MODE=agent` must stay DB-free and read-only (`GET` allowlist in `server/agent-api.ts`). ESLint enforces `client ↛ server`, `shared ↛ client/server`, and `agent ↛ db/storage/runtime`.
- **Demo mode**: `/demo` runs the real `AppShell` against `shared/demo-fleet/` via `clientFetch` interception with zero `/api/*` calls and isolated `pideck.demo.*` storage.
- **Release sync**: `package.json` (`version`, `releaseDate`), `package-lock.json`, `CHANGELOG.md`, and `README.md` (`**Current version: x.y.z**`) are checked by `tests/unit/release.test.ts`; every API route must be in `server/openapi-registry.ts`, with `docs/openapi.json` in sync (`npm run generate:openapi` after a version bump or route change), checked by `tests/unit/api-docs.test.ts`.

## Architecture Overview

```text
Browser (React 19 SPA · route-split · virtualized logs · inline SVG sparklines)
   │  Same-origin HTTPS + HttpOnly SameSite=Strict session cookie
   ▼
Hub (Express 5 · server/routes.ts -> server/routes/* -> server/services/*)
   ├──► PostgreSQL 18 (users, sessions, historical_metrics, historical_rollups 90d,
   │                   alerts, alert_policies, quiet_windows, fleet_inventory, notifications)
   ├──► Remote / Fixture Agents (Bearer SHA-256 · GET allowlist · DB-free)
   ├──► Webhook / ntfy / Kuma push Receivers (DNS-pinned SSRF guard · HMAC / Bearer / token in secret)
   └──► Hub Host (/proc, /sys, systemd read-only, Docker, PM2, cron, apt)
```
