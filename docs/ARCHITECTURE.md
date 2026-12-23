# PiDeck Architecture and Trust Boundaries

PiDeck has two deployment roles plus an in-browser synthetic demo mode:

- **Hub**: Serves the React SPA, session authentication (password + optional Firebase Google OAuth), PostgreSQL-backed history, 90-day hourly rollups, alerts, alert notifications, fleet inventory, and explicitly authorized hub-only actions.
- **Remote agent** (`PIDECK_MODE=agent`): A small, database-free, read-only HTTP service on another Linux host (or a deterministic synthetic fixture agent via `PIDECK_AGENT_FIXTURE=<host-id>`).
- **Interactive demo** (`/demo`): Runs the real PiDeck React UI in-browser against a pure deterministic 4-host model (`shared/demo-fleet/`), with zero `/api/*` network requests and isolated `pideck.demo.*` storage.

```mermaid
flowchart LR
  B[Browser] -->|Same-origin HTTPS session| H[Hub API & SPA]
  H -->|Hub-only DB access| DB[(PostgreSQL 18)]
  H -->|Bearer token; fixed GET allowlist| A[Remote Agent / Fixture Agent]
  H -->|DNS-pinned HTTPS egress| N[Webhook / ntfy / Kuma]
  H -->|Local /proc, /sys & bounded actions| OS[Hub Host]
  A -->|Read-only probes| AO[Agent Host]
```

## Boundary Responsibilities

| Component | Authentication & Data Boundary | Allowed Work |
|---|---|---|
| Browser | Same-origin `HttpOnly` `SameSite=Strict` cookie; never receives agent tokens or notification secrets | Call hub APIs; run authenticated hub actions |
| Hub | Session auth, optional Firebase email allowlist, same-origin CSRF guard on mutations, strict CSP | Persist history/rollups/alerts/notifications/inventory; proxy allowlisted agent GETs; execute bounded hub actions |
| Agent | Bearer token verified against SHA-256 digest (`timingSafeEqual`); ESLint-enforced no-DB boundary | Serve allowlisted GETs; redact secrets before returning log tails |
| Notification Egress | DNS resolved once, IP validated & pinned on socket, redirects blocked, 5s total deadline plus socket idle timeout, 4 KiB cap | Deliver alert open/resolve/test payloads to HTTPS public targets (RFC1918/ULA opt-in via `PIDECK_NOTIFY_ALLOW_PRIVATE=1`) |
| PostgreSQL 18 | Hub process only; forward-only Drizzle migrations (`0000`–`0006`) | Store users, sessions, `historical_metrics`, `historical_rollups`, `alerts`, `alert_policies`, `quiet_windows`, `fleet_inventory_snapshots`, `notification_channels`, `notification_deliveries` |

## Live Channel

```mermaid
sequenceDiagram
  participant B as Browser tab
  participant H as Hub (/api/stream)
  participant R as GET handlers / agent proxy
  B->>H: EventSource ?host&topics&speed (session cookie)
  H-->>B: ready
  loop each topic at its polling cadence, once for all viewers
    H->>R: same handler the API route uses
    R-->>H: status + JSON body
    H-->>B: update (changed) or same
  end
  H-->>B: ping every 25 s, session re-checked
  Note over B,H: logout, password change, expiry, SIGTERM end the stream; the tab polls and retries
```

- A pushed value runs through the query's own `queryFn` in the browser, so schema checks, error cards and the cache are the same as for a fetched one.
- The route detaches `req.session` before the first byte: `express-session` would otherwise extend the session when the stream ends. A visible page keeps its session alive with one `/api/auth/me` every 10 minutes.
- Offline hosts are re-read at most once a minute; the first topic that answers wakes the others.
- Proxies must not buffer the response. The hub sends `X-Accel-Buffering: no` for nginx; behind a proxy that buffers anyway, pages fall back to polling after 8 seconds.

## Sampling and 90-Day Hourly Rollups

```mermaid
sequenceDiagram
  participant S as Hub Sampler (60s)
  participant A as Remote Agents
  participant DB as PostgreSQL 18
  S->>A: Parallel GET /api/agent/sample (5s per-host budget)
  A-->>S: Raw kernel counters + compact systemd states
  S->>DB: Acquire pg_try_advisory_xact_lock
  S->>DB: INSERT historical_metrics (UTC ISO)
  S->>DB: Upsert historical_rollups (UTC hour avg + max)
  S->>DB: Prune raw > PIDECK_HISTORY_HOURS & rollups > PIDECK_ROLLUP_DAYS
  S->>DB: Evaluate temperature / disk / service / offline alerts
```

- Raw `historical_metrics` (`timestamp without time zone` storing UTC wall time) serves `15m`, `1h`, `6h`, `24h`, and `3d`.
- Hourly `historical_rollups` (`hour timestamptz` with unique index `(host_id, hour)`) stores avg + max counters for `7d`, `30d`, and `90d` (`PIDECK_ROLLUP_DAYS`, default 90, 1–365). Empty hours have no row, preserving outage gaps on charts.
- `alerts` keeps resolved alerts for `PIDECK_ALERT_DAYS` (365), with what became of their "opened" message (`notification`). `GET /api/alerts/history` pages by start time and id.
- `audit_events` holds who did what, for `PIDECK_AUDIT_DAYS` (365). `audit()` (`server/services/audit.ts`) writes the log line at once and the row in the background, so a database that is down never fails an action. Failed sign-ins get at most ten rows a minute and one row that counts the rest. Agents have no database: their `[audit]` lines are only in their log.
- All cutoff math is computed in JS/UTC (`date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC')`), verified under non-UTC PostgreSQL `TimeZone` (`Asia/Taipei`).

## Alert Notification Delivery Flow

```mermaid
sequenceDiagram
  participant AM as AlertManager
  participant D as NotificationDispatcher
  participant QW as Quiet Windows / Dedupe
  participant E as DNS-Pinned Egress Guard
  participant R as Webhook / ntfy Receiver
  AM->>D: onTransition("opened" | "resolved", alert)
  D->>QW: Check active quiet windows & (channel, alert, event) dedupe
  alt Suppressed or Rate-Limited
    D-->>D: Record delivery status (no outbound socket)
  else Allowed
    D->>E: Resolve DNS once -> validate ALL IPs -> connect to pinned IP
    E->>R: POST (HMAC-SHA256 or Bearer token, no redirects, 5s timeout)
    R-->>E: 2xx (or retry up to 3x on 5xx/429/network error)
    D-->>D: Scrub secret from error & retain last 50 deliveries/channel
  end
```

Uptime Kuma channels (3.2) take no part in the per-event flow above. At the end of every sampler tick,
inside the advisory lock, the sampler calls `pushState(openAlerts)`: each enabled Kuma channel gets
`…/api/push/<token>?status=down` while any alert is open on a host outside a quiet window, `status=up`
otherwise, with up to three alerts in `msg`. Kuma marks the monitor down when the pushes stop, so a
stuck sampler or a dead hub alerts too. Delivery rows are written only on a change.

## Container Deployment & Fixture Agents

- `Dockerfile` builds a multi-arch (`linux/amd64`, `linux/arm64`) non-root (`UID 10001`) image under `tini`, digest-pinned to `node:24-bookworm-slim`, stripping `npm`/`corepack`/`yarn` from the runtime layer.
- `compose.yaml` runs hub + PostgreSQL 18 bound to `127.0.0.1` (`read_only: true`, `cap_drop: [ALL]`, `no-new-privileges: true`).
- `compose.host.yaml` mounts host `/proc` and `/sys` read-only via `PIDECK_PROC_ROOT` / `PIDECK_SYS_ROOT`, plus `/etc/hostname` and `/etc/os-release` via `PIDECK_HOST_ETC` (3.2.1). `server/services/host-view.ts` then reads the host's network namespace and mount table from `<proc>/1/{net,mounts}` and measures the host filesystem holding `/etc` with `statfs`, because the image has no `ip`/`ss` and `df`/`mount` would describe the container.
- `compose.demo.yaml` boots a zero-config 4-host stack (`hub` + `pi-media`, `vps-edge`, `nas` running with `PIDECK_MODE=agent` and `PIDECK_AGENT_FIXTURE=<id>`). Fixture agents print a loud startup banner and return `fixture: true` in `/api/agent/info` so the UI badges them `synthetic`.

## Interactive Demo Isolation (`/demo`)

- `/demo` and `/demo/*` mount the real `AppShell` inside Wouter `<Route path="/demo" nest>` with an isolated `QueryClient`, isolated `pideck.demo.*` `localStorage` keys, and a centralized `clientFetch` interceptor (`client/src/demo/demo-adapter.ts`).
- Every read is served synchronously in-browser from `shared/demo-fleet/`; mutations toast `"Demo is read-only"` and never contact `/api/*`. Real user sessions, cookies, and `pideck:prefs:v1` are untouched.

## Key Code Boundaries (Enforced by ESLint)

- `client/src/**` may never import from `server/**`.
- `shared/**` may never import from `client/**` or `server/**`.
- `server/agent.ts` and `server/services/agent-logs/**` may never import `db`, `storage`, `runtime`, `drizzle-orm`, or `pg`.
- Hub database access uses one lazy `pg.Pool` (`server/pg-pool.ts`) shared by Drizzle (`node-postgres`), storage and `connect-pg-simple`; `PIDECK_DB_POOL_MAX` is its single size setting.
- `server/routes.ts` is pure wiring; domain handlers live in `server/routes/*` and domain services in `server/services/*`.
