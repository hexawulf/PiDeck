# PiDeck API

PiDeck serves a same-origin JSON API below `/api`. The hub owns authentication, persistence, alert evaluation, alert notifications, history rollups, and fleet aggregation. All `/api/*` routes require an authenticated session except `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/firebase-login`, `POST /api/auth/logout`, and `GET /api/auth/me`. Mutations require JSON and pass the global same-origin check (`server/middleware/sameOrigin.ts`).

## Health and Authentication

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/healthz` | Public lightweight process liveness probe (204 No Content, no DB query) |
| `GET` | `/api/health` | Public database reachability and schema migration readiness probe |
| `POST` | `/api/auth/login` | Password sign-in (`{ "password": "…" }`); sets HttpOnly `SameSite=Strict` session cookie |
| `POST` | `/api/auth/firebase-login` | Exchange a verified Firebase ID token for a session (allowlisted emails only) |
| `POST` | `/api/auth/logout` | Destroy the current session |
| `GET` | `/api/auth/me` | Return auth status, transport flags, maintenance state, `historyHours`, `rollupDays`, and public Firebase config |
| `POST` | `/api/auth/change-password` | Change admin password, regenerate caller session, and revoke all other sessions |

## Fleet Overview, History, Alerts, Inventory, and Proxy

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/hosts` | Configured hosts with status, version, protocol, platform, capabilities, and `fixture` flag |
| `GET` | `/api/overview` | Fleet samples, 1h `cpuSparkline`, open alerts, service summaries, `generatedAt`, `historyHours`, `rollupDays`, and `quietUntil` |
| `GET` | `/api/history` | Per-host history (`?host=<id>&range=15m\|1h\|6h\|24h\|3d\|7d\|30d\|90d`); `7d`/`30d`/`90d` read from hourly `historical_rollups` |
| `GET` | `/api/system/history` | Local hub raw history alias (2.4 shape) |
| `GET` | `/api/stream` | Live channel (server-sent events): `?host=<id>&topics=system/info,alerts&speed=live\|relaxed\|slow`. Events: `ready`, `update {t: topic, s: status, b: body}`, `same {t}`, `ping`. Topics are listed in `shared/live-topics.ts`. `429` above 4 streams per session |
| `GET` | `/api/alerts` | Open and recently resolved alerts (`?host=all\|<id>`) with `suppressed` quiet-window flag |
| `GET` | `/api/alerts/history` | Alerts of the last `PIDECK_ALERT_DAYS`, newest first: `?host=<id>&type=temperature\|disk\|offline\|service&severity=warning\|critical&from=<ISO>&to=<ISO>&limit=1..200&before=<next>`. `total` and `hosts` come with the first page |
| `GET` | `/api/alerts/history.csv` | The same filters as a CSV file, up to 100,000 alerts |
| `GET` | `/api/audit` | Who did what, newest first: `?area=<area>&result=ok\|failed&q=<text>&from=<ISO>&to=<ISO>&limit=1..200&before=<next>`. Kept for `PIDECK_AUDIT_DAYS`; no route changes or deletes an entry |
| `GET` | `/api/audit.csv` | The same filters as a CSV file, up to 500,000 entries |
| `GET` | `/api/audit.ndjson` | The same as one JSON object per line |
| `GET` | `/api/system/alerts` | Local hub open alerts alias (2.4 shape) |
| `GET` | `/api/inventory` | Latest and previous fleet inventory snapshots and changed fields per host |
| `GET` | `/api/hosts/:id/{*rest}` | Read-only hub proxy to an allowlisted remote agent `GET` path |

## Alert Policies, Quiet Windows, and Notifications

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/alert-policies` | Read temperature and disk alert thresholds and consecutive-sample hysteresis settings |
| `PUT` | `/api/alert-policies` | Update alert policy thresholds with bounds and hysteresis validation |
| `GET` | `/api/quiet-windows` | List currently active fleet-wide and per-host quiet windows |
| `POST` | `/api/quiet-windows` | Create a bounded quiet window (`{ "hostId"?: "<id>", "durationMinutes": 5..10080 }`) |
| `GET` | `/api/notifications/channels` | List configured webhook / ntfy / Kuma channels (secrets masked as `hasSecret` boolean) |
| `POST` | `/api/notifications/channels` | Create a webhook, ntfy or Kuma (`type: "kuma"`) channel (enforces HTTPS + SSRF egress validation). For Kuma, the pasted push URL's token moves into the masked secret and only `…/api/push/` is stored |
| `PUT` | `/api/notifications/channels/:id` | Update a notification channel (preserves existing secret unless replaced or cleared) |
| `DELETE` | `/api/notifications/channels/:id` | Delete a notification channel and cascade its delivery log |
| `POST` | `/api/notifications/channels/:id/test` | Send an immediate test delivery through the DNS-pinned SSRF guard and record its result |
| `GET` | `/api/notifications/deliveries` | List recent notification deliveries (up to last 50 per channel; optional `?channelId=<id>`). Kuma channels log `event: "state"` rows only when the fleet state changes or pushes start/stop failing |

## Diagnostics

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/diagnostics/bundle` | Generate a redacted, allowlisted diagnostic JSON attachment (capped at 256 KiB / 50 log lines) |

## Local Host Metrics, Logs, and Services

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/system/info` | Current CPU, memory, temperature, network IP/bandwidth, disk I/O, OS metadata, and top processes |
| `GET` | `/api/reboot-check` | Whether `/var/run/reboot-required` is present (in a container: `available: false`, the host's `/run` is not visible) |
| `GET` | `/api/services` | Read-only systemd unit status for configured `PIDECK_SERVICES` and failed units |
| `GET` | `/api/metrics/filesystems` | Physical filesystem usage (excludes pseudo-filesystems) |
| `GET` | `/api/metrics/mounts` | Active mount points (`device`, `mountpoint`, `fstype`, `options`) |
| `GET` | `/api/metrics/ram` | Memory totals and utilization from `/proc/meminfo` |
| `GET` | `/api/metrics/swap` | Swap totals and usage from `/proc/meminfo` |
| `GET` | `/api/metrics/top-processes` | Top processes by live `/proc/<pid>/stat` CPU delta |
| `GET` | `/api/metrics/cpu-freq` | Per-core CPU frequency from `/sys/devices/system/cpu` |
| `GET` | `/api/metrics/thermal-zones` | Thermal zone sensors from `/sys/class/thermal` |
| `GET` | `/api/metrics/power-status` | Raspberry Pi `vcgencmd` throttling/voltage status (or calm unavailable state) |
| `GET` | `/api/metrics/nvme` | NVMe SMART health via `smartctl` (or calm unavailable state) |
| `GET` | `/api/metrics/ip-config` | Network interface IPv4/IPv6 configuration |
| `GET` | `/api/metrics/listening-ports` | Listening TCP/UDP sockets |
| `GET` | `/api/metrics/firewall-status` | UFW firewall status (or calm unavailable state) |
| `GET` | `/api/hostlogs` | List readable configured/project/nginx/pm2 local log files |
| `GET` | `/api/hostlogs/:id` | Read redacted tail of one local log file (`?tail=10..5000&grep=<pattern>`) |
| `GET` | `/api/hostlogs/:id/follow` | Only what is new since the last answer (`?after=<cursor>&tail=10..5000&grep=<pattern>`) |
| `GET` | `/api/hostlogs/:id/download` | The whole redacted log file, `.gz` unpacked |
| `GET` | `/api/hostlogs/:id/search` | Search the whole redacted log (`?q=<pattern>`): line numbers, up to 1,000 matches |

## Hub-Only Management Actions

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/docker/containers` | List Docker containers via read-only Engine API |
| `POST` | `/api/docker/containers/:id/start` | Start a Docker container |
| `POST` | `/api/docker/containers/:id/stop` | Stop a Docker container |
| `POST` | `/api/docker/containers/:id/restart` | Restart a Docker container |
| `GET` | `/api/pm2/processes` | List PM2 processes (or unavailable if pm2 is not installed) |
| `POST` | `/api/pm2/processes/:name/restart` | Restart a named PM2 process (`all` refused) |
| `POST` | `/api/pm2/processes/:name/stop` | Stop a named PM2 process (`all` and PiDeck itself refused) |
| `GET` | `/api/cron/jobs` | Read the current user's crontab entries |
| `POST` | `/api/cron/run` | Run one exact command currently present in the crontab |
| `GET` | `/api/system/update` | Poll status of an in-progress OS update job |
| `POST` | `/api/system/update` | Start an apt update/upgrade job (returns 409 when `PIDECK_DISABLE_SYSTEM_UPDATE=1`) |

## Remote Agent API (`PIDECK_MODE=agent`, Read-Only)

Agents authenticate requests with `Authorization: Bearer <token>` (compared against SHA-256) and accept **GET only** for the fixed allowlist in `server/agent-api.ts`:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/agent/info` | Agent version, `protocolVersion`, platform metadata, `capabilities`, and optional `fixture: true` |
| `GET` | `/api/agent/sample` | Raw kernel counters + compact systemd services for the hub's 60s sampler |
| `GET` | `/api/agent/logs` | List configured remote file, journald, and Docker log sources (when `PIDECK_AGENT_LOGS=on`) |
| `GET` | `/api/agent/logs/:id` | Read redacted tail of one configured remote log source (`?lines=1..2000&filter=...`) |

Agents also serve the read-only metric endpoints above (`/api/system/info`, `/api/reboot-check`, `/api/services`, `/api/docker/containers`, `/api/pm2/processes`, and `/api/metrics/*`) and never connect to PostgreSQL or expose mutation routes.
