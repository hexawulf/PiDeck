# PiDeck architecture and trust boundaries

PiDeck has two deployment roles. The **hub** provides the browser UI, session authentication, database-backed history and alerts, fleet aggregation, and the explicitly enabled host-management operations. A **remote agent** is a small read-only HTTP service on another Linux host. The browser talks only to its same-origin hub; the hub proxies selected reads to agents.

```mermaid
flowchart LR
  B[Browser] -->|Same-origin HTTPS session| H[Hub API and UI]
  H -->|Hub-only database access| DB[(PostgreSQL)]
  H -->|Bearer token; fixed GET allowlist| A[Remote agent]
  H -->|Local reads and bounded hub actions| OS[Hub host]
  A -->|Read-only probes| AO[Agent host]
```

## Boundary responsibilities

| Component | Authentication and data boundary | Allowed work |
|---|---|---|
| Browser | Same-origin session cookie; no direct agent credentials | Read hub APIs and submit authenticated hub operations |
| Hub | Session auth, Firebase allowlist where enabled, same-origin checks on every mutation | Read/write hub-owned records; aggregate fleet data; proxy allowlisted agent GETs; run explicitly supported hub management actions |
| Agent | Hub bearer token; token digest stored locally | Serve allowlisted GETs and redact log output before returning it |
| PostgreSQL | Hub process only | Store users, sessions, history, alerts, alert policies, quiet windows, and inventory snapshots |

The agent path is deliberately database-free: agent startup and handlers must not import `server/storage` or call `getDb()`. `server/agent-api.ts` is the method/path boundary on both sides of the proxy. It accepts GET only, validates paths and log parameters, and rejects mutations. Agent app semver is informational; protocol and per-feature capabilities decide whether the hub can use sampling, logs, services, or paths.

## Hub and agent behavior

| Feature | Hub behavior | Agent behavior |
|---|---|---|
| Authentication | Session cookie for browser API; verifies Firebase tokens server-side when configured | Requires the configured hub bearer token |
| Database | Owns schema migrations, queries, sampler, and retention | No database dependency or connection |
| Metrics and history | Samples local host and configured agents; stores fleet history | Answers read-only current metric requests and sample data |
| Alerts | Evaluates configured temperature/disk policies and offline state; applies bounded quiet windows to notification state | Does not create or persist alerts |
| Inventory | Stores normalized snapshots, detects drift, and prunes retention under the sampler advisory lock | Reports host platform and capabilities through agent info |
| Logs | Authenticated local/remote reads; diagnostic exports require explicit log opt-in and are redacted | Reads only configured sources and redacts before returning lines |
| Management | Hub-only authenticated Docker, PM2, cron, and system update routes, guarded by same-origin checks | No mutation routes; remote host proxy rejects non-GET requests |

## Persistence and time

Database schema changes are forward-only migrations. Alert timestamps, quiet-window bounds, and inventory capture times are absolute `timestamptz` instants written explicitly from JavaScript. Historical metric timestamps retain their existing UTC wall-time representation; do not use SQL `now()` for that column. The partial unique index `alerts_one_open_per_host_type` ensures at most one unresolved alert per host and type.

## Demo mode

`/demo` is a client-only synthetic preview. Its fixtures live in the frontend and its interactions do not call `/api`; it does not load host configuration, credentials, or Firebase state. Production authentication and API checks are unchanged. See the README for the local launch command.

## Key implementation boundaries

- Agent method/path checks: `server/agent-api.ts` and `server/agent.ts`.
- Hub authentication and same-origin enforcement: `server/routes.ts` and `server/middleware/sameOrigin.ts`.
- Hub/agent compatibility and capability reporting: `server/hosts.ts`.
- Alert policies and quiet windows: `server/services/alert-policies.ts` and `server/services/alerts.ts`.
- Inventory collection and retention: `server/services/fleet-inventory.ts` and the hub sampler.
- Diagnostic field allowlist and redaction: `server/services/diagnostic-bundle.ts`.
