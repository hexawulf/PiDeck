# PiDeck API

PiDeck serves a same-origin JSON API below `/api`. The hub owns authentication, persistence, alert evaluation, and fleet aggregation. All API routes require an authenticated session except `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/firebase-login`, `POST /api/auth/logout`, and `GET /api/auth/me`. Mutations require JSON and pass the global same-origin check.

## Authentication

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/auth/login` | Password login; JSON `{ "password": "…" }` |
| `POST` | `/api/auth/firebase-login` | Exchange a Firebase ID token for a session |
| `POST` | `/api/auth/logout` | End the session |
| `GET` | `/api/auth/me` | Return the current authentication state |
| `GET` | `/api/health` | Public process/database health probe |

Sessions are cookie based. Do not send credentials or bearer tokens in URLs.

## Fleet overview and hosts

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/hosts` | Configured host status, agent version, protocol, platform, and capabilities |
| `GET` | `/api/overview` | Fleet samples, open alerts, service summaries, `generatedAt`, and quiet-window status |
| `GET` | `/api/history?host=local&range=24h` | Host history; ranges are `15m`, `1h`, `6h`, `24h`, `3d`, `7d` |
| `GET` | `/api/alerts?host=all` | Recent open and resolved alert records; host may be `local`, configured ID, or `all` |
| `GET` | `/api/inventory` | Latest and previous inventory snapshots and changed fields per host |
| `GET` | `/api/hosts/{id}/{agent-path}` | Read-only proxy to an allowlisted agent GET path |

Overview host entries include `sample` (with its own `at` timestamp), `alerts`, and `quietUntil`. A client should compare `sample.at` with top-level `generatedAt` to identify stale samples. Alert objects include `suppressed` while a quiet window applies; quiet windows suppress notifications, not monitoring or alert recording.

The proxy accepts only the documented agent GET allowlist. It rejects non-GET requests and unknown paths. Remote log listing and reads use `/api/hosts/{id}/agent/logs` and `/api/hosts/{id}/agent/logs/{sourceId}?lines=N&filter=...`; source IDs and query values are validated and bounded.

## Alert policies and quiet windows

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/alert-policies` | Read temperature and disk thresholds and consecutive-sample settings |
| `PUT` | `/api/alert-policies` | Replace policy values after schema and bounds validation |
| `GET` | `/api/quiet-windows` | List currently active fleet/host quiet windows |
| `POST` | `/api/quiet-windows` | Create a bounded quiet window; JSON `{ "hostId": "local", "durationMinutes": 60 }` |

Quiet windows accept an optional `hostId` (omit it for fleet-wide silence) and durations from 5 minutes through 7 days. Active windows are capped; the API returns `429` if the cap is reached. Policies cover temperature and disk usage, with separate trigger and clear thresholds to provide hysteresis. Alert types include `temperature`, `disk`, and `offline`.

## Diagnostic bundle

`POST /api/diagnostics/bundle` creates a server-side, allowlisted JSON attachment for a configured host. Example body:

```json
{"hostId":"local","includeLogs":false,"lines":50,"hours":24}
```

`hostId` is required. `includeLogs` defaults to false; when enabled, remote logs are read only from a configured agent source. `lines` is limited to 1–50 and `hours` to 1–24. The bundle omits alert messages and host labels, redacts included log lines, and is capped at 256 KiB, 50 lines, and 4096 bytes per line. Unknown hosts return `404`; invalid input returns `400`.

## Host and system APIs

The authenticated hub also exposes the local monitoring and management endpoints, including `GET /api/system/info`, `GET /api/services`, `GET /api/reboot-check`, `GET /api/docker/containers`, `GET /api/pm2/processes`, metrics under `/api/metrics/*`, and configured log readers. State-changing operations include Docker container start/stop/restart, PM2 actions, cron execution, and system update. These are authenticated hub operations; agent paths remain read-only.

## Agent API contract

Agents authenticate hub requests with their configured bearer token. The agent accepts **GET only** for `/api/agent/info`, `/api/agent/sample`, `/api/agent/logs` and a validated log source, `/api/system/info`, supported `/api/metrics/*` paths, `/api/reboot-check`, `/api/docker/containers`, `/api/pm2/processes`, and `/api/services`. The exact path allowlist is maintained in `server/agent-api.ts`. The agent does not connect to the hub database and does not expose mutation endpoints.

`GET /api/agent/info` reports `version`, `protocolVersion`, `platform`, and boolean `capabilities` (`sample`, `logs`, `services`, `paths`). Hub/agent app versions can differ; capability availability, rather than matching semver majors, determines which features the hub can use.

For implementation details and trust boundaries, see [Architecture](./ARCHITECTURE.md).
