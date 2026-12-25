# PiDeck configuration reference

Generated from `server/config-schema.ts` by `npm run generate:config-docs` —
do not edit by hand (`tests/unit/config-docs.test.ts` fails on drift).
`.env.example` is generated from the same source; placeholders only, never real values.

At startup the hub validates every variable against the one Zod schema
(`envSchema` in `server/config-schema.ts`) and lists **every invalid variable at
once**; variables marked *startup error* refuse to start (all of them listed together),
the rest fall back to their default with a warning, exactly as before.

| Variable | Default | Startup error | Secret | Read at | Description |
|---|---|---|---|---|---|
| `NODE_ENV` | — | — | no | server/config.ts, server/hub.ts, … | production = Secure session cookie, built SPA from dist/. The installer sets it; leave unset for `npm run dev`. Placeholder: `NODE_ENV=production` |
| `PORT` | 5006 | — | no | server/hub.ts | Listen port (the reverse proxy forwards to 127.0.0.1:PORT). Placeholder: `PORT=5006` |
| `SESSION_SECRET` | — | in production | yes | server/config.ts:resolveSessionSecret | Long random string (openssl rand -hex 32). Mandatory in production: at least 32 characters, not starting with the placeholder prefix CHANGE_ME. Outside production a missing/placeholder value gets an ephemeral random secret. Placeholder: `SESSION_SECRET=CHANGE_ME_SESSION_SECRET_LONG_RANDOM` |
| `DATABASE_URL` | — | — | yes | server/db.ts, server/pg-pool.ts | PostgreSQL: users, sessions, metric history. Placeholder: `DATABASE_URL=postgresql://pideck:CHANGE_ME@localhost:5432/pideck` |
| `PIDECK_DB_POOL_MAX` | 10 (1–100) | — | no | server/config.ts:dbPoolMax | Maximum clients in the one pool shared by Drizzle, storage and sessions. Placeholder: `PIDECK_DB_POOL_MAX=10` |
| `APP_PASSWORD` | — | — | yes | server/services/env-password.ts | Optional extra admin password from the environment (always accepted in addition to the database password; cannot be changed from Settings). Recovery only. Placeholder: `APP_PASSWORD=` |
| `APP_PASSWORD_FILE` | — | — | yes | server/services/env-password.ts | 0600 file with an extra admin password, same semantics as APP_PASSWORD. Placeholder: `APP_PASSWORD_FILE=/home/you/.config/pideck/admin-password` |
| `FIREBASE_ENABLED` | off | — | no | server/services/firebase-auth.ts | Enable Sign in with Google, restricted to FIREBASE_ALLOWED_EMAILS. Local password login stays as fallback. Accepted: true/1/yes (any case). Placeholder: `FIREBASE_ENABLED=true` |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | — | — | yes | server/services/firebase-auth.ts | Path to the downloaded service-account JSON (chmod 0600). Placeholder: `FIREBASE_SERVICE_ACCOUNT_PATH=/home/pideck/.config/pideck/firebase-service-account.json` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | — | — | yes | server/services/firebase-auth.ts | The service-account JSON inline (alternative to the path). Placeholder: `FIREBASE_SERVICE_ACCOUNT_JSON=` |
| `FIREBASE_ALLOWED_EMAILS` | — | — | no | server/services/firebase-auth.ts | Comma-separated allowlist, strictly enforced on the server. Placeholder: `FIREBASE_ALLOWED_EMAILS=admin@example.com,ops@example.com` |
| `FIREBASE_CLIENT_API_KEY` | — | — | no | server/services/firebase-auth.ts | Public Firebase client parameters (Firebase Console › Project settings). Placeholder: `FIREBASE_CLIENT_API_KEY=AIzaSy...` |
| `FIREBASE_CLIENT_AUTH_DOMAIN` | — | — | no | server/services/firebase-auth.ts | Public Firebase client auth domain. Placeholder: `FIREBASE_CLIENT_AUTH_DOMAIN=your-project-id.firebaseapp.com` |
| `FIREBASE_CLIENT_PROJECT_ID` | — | — | no | server/services/firebase-auth.ts | Public Firebase client project id. Placeholder: `FIREBASE_CLIENT_PROJECT_ID=your-project-id` |
| `FIREBASE_CLIENT_APP_ID` | — | — | no | server/services/firebase-auth.ts | Public Firebase client app id. Placeholder: `FIREBASE_CLIENT_APP_ID=1:1234567890:web:...` |
| `CSP_ENFORCE` | true in production | — | no | server/security.ts | Set false (or CSP_REPORT_ONLY=true) to switch the Content-Security-Policy to Report-Only. Placeholder: `CSP_ENFORCE=true` |
| `CSP_REPORT_ONLY` | false | — | no | server/security.ts | Report-Only mode for the CSP. Placeholder: `CSP_REPORT_ONLY=false` |
| `PIDECK_INSECURE_HTTP` | off | — | no | server/config.ts:insecureHttp | Plain-HTTP LAN mode: session cookie without `Secure`, so http://<ip>:PORT can log in. Trusted networks only — the cookie then travels unencrypted. Only the exact value 1 enables it. Placeholder: `PIDECK_INSECURE_HTTP=1` |
| `PIDECK_BIND` | — | hub mode | no | server/config.ts:hubBind | Hub listen address. Default 0.0.0.0 (needed for --lan-http); behind a reverse proxy on the same host use 127.0.0.1 so the port is off the network. In production without PIDECK_INSECURE_HTTP the default is 127.0.0.1. Must be an IP address or localhost. Placeholder: `PIDECK_BIND=127.0.0.1` |
| `TRUST_PROXY` | — | — | no | server/config.ts:trustProxy | Express "trust proxy": unset = 1 (one reverse proxy, the documented setup). false/0/no/off = no proxy (--lan-http). A number = that many hops; anything else passes through (e.g. loopback). Placeholder: `TRUST_PROXY=false` |
| `PIDECK_CLOUDFLARE` | off | — | no | server/config.ts:trustCloudflare | Behind Cloudflare's proxy only: count login attempts per CF-Connecting-IP. Leave unset otherwise (the header is client-controlled without Cloudflare). Only 1 enables it. Placeholder: `PIDECK_CLOUDFLARE=1` |
| `PIDECK_CORS_ORIGIN` | — | — | no | server/config.ts:corsOrigins | Extra origins allowed to call the API with credentials (comma-separated https?://host[:port], trailing slash allowed). Unset = no CORS headers; the UI is same-origin. Placeholder: `PIDECK_CORS_ORIGIN=https://pideck.example.org` |
| `COOKIE_DOMAIN` | — | — | no | server/hub.ts | Session cookie domain. Unset = host-only cookie (recommended). Placeholder: `COOKIE_DOMAIN=example.org` |
| `SESSION_COOKIE_DOMAIN` | — | — | no | server/hub.ts | Same as COOKIE_DOMAIN; takes precedence. Placeholder: `SESSION_COOKIE_DOMAIN=example.org` |
| `PIDECK_LOGS_DIR` | $HOME/logs | — | no | server/config.ts | Directory of project logs (*.log) shown under "Project". Placeholder: `PIDECK_LOGS_DIR=/home/you/logs` |
| `PM2_LOGS_DIR` | $HOME/.pm2/logs | — | no | server/config.ts | pm2 logs directory. Placeholder: `PM2_LOGS_DIR=/home/you/.pm2/logs` |
| `PIDECK_HOST_LOGS` | — | — | no | server/config.ts:parseHostLogs | Extra host log files: comma-separated [id:]Label=/absolute/path. The optional id keeps pins stable; missing files are hidden. The nginx access/error logs and PiDeck's own pm2 logs are always offered. Placeholder: `PIDECK_HOST_LOGS=app_out:My App Output=/var/log/myapp/out.log,app_err:My App Error=/var/log/myapp/error.log` |
| `PIDECK_NVME_DEVICE` | — | — | no | server/services/unavailable.ts | NVMe device for NVMe Health (smartctl). Default: first /dev/nvme0..3 found. Placeholder: `PIDECK_NVME_DEVICE=/dev/nvme0` |
| `PIDECK_PROC_ROOT` | /proc | — | no | server/services/proc.ts | Test/Docker override for the /proc mount (compose.host.yaml mounts the host's /proc read-only). Placeholder: `PIDECK_PROC_ROOT=/host/proc` |
| `PIDECK_SYS_ROOT` | /sys | — | no | server/services/proc.ts | Test/Docker override for the /sys mount. Placeholder: `PIDECK_SYS_ROOT=/host/sys` |
| `PIDECK_HOSTS` | — | — | no | server/config.ts:parseHosts | The other machines (agents) the hub shows, as id=url pairs. Ids are [a-z0-9-]{1,32} ("local" is the hub itself); URLs http(s)://host[:port] with no path, credentials or query. A host without a valid token is skipped with a warning. Placeholder: `PIDECK_HOSTS=node2=http://192.0.2.10:5016` |
| `PIDECK_HOST_TOKEN_<ID>` | — | — | yes | server/config.ts:parseHosts | One token per host: PIDECK_HOST_TOKEN_<ID> (id upper-cased, - → _). Printable ASCII, 16–512 chars. Written by scripts/install.sh --add-host; the token itself is never logged. Placeholder: `PIDECK_HOST_TOKEN_<ID>=<the token the agent printed once>` |
| `PIDECK_HOST_LABELS` | — | — | no | server/config.ts:parseHosts | Optional names for the host switcher, id=Label pairs (max 64 chars). Placeholder: `PIDECK_HOST_LABELS=node2=node2 (LAN)` |
| `PIDECK_WORKSTATIONS` | — | — | no | server/config.ts:parseHosts | Hosts that are switched off now and then (comma-separated ids from PIDECK_HOSTS). Offline is normal for them: no "offline" alert, not counted as a problem, and the Fleet page shows since when they are off. Placeholder: `PIDECK_WORKSTATIONS=node2` |
| `PIDECK_HOST_TIMEOUT_<ID>` | — | — | no | server/config.ts:parseHosts | Optional: more time (seconds, 1–9; default 5) for a slow host, e.g. a NAS that answers late during a media library scan. Placeholder: `PIDECK_HOST_TIMEOUT_<ID>=9` |
| `PIDECK_MODE` | — | — | no | server/config.ts:isAgentMode | agent = the read-only agent (server/agent.ts); anything else is the hub. Placeholder: `PIDECK_MODE=agent` |
| `PIDECK_AGENT_BIND` | 127.0.0.1 | in agent mode | no | server/config.ts:agentConfig | Agent listen address (default 127.0.0.1; the installer uses this machine's LAN address). Allow only the hub in the firewall. Must be an IP address or localhost. Placeholder: `PIDECK_AGENT_BIND=192.0.2.10` |
| `PIDECK_AGENT_PORT` | 5016 | in agent mode | no | server/config.ts:agentConfig | Agent listen port. Placeholder: `PIDECK_AGENT_PORT=5016` |
| `PIDECK_AGENT_TOKEN_SHA256` | — | in agent mode | yes | server/config.ts:agentConfig | SHA-256 (64 lower-case hex digits) of the agent's token; the token itself is never stored here. The agent refuses to start without a valid value. Placeholder: `PIDECK_AGENT_TOKEN_SHA256=<64 hex digits>` |
| `PIDECK_AGENT_FIXTURE` | — | always | no | server/config.ts:agentFixtureHost | Synthetic fixture agent (tests/demo): requires BOTH PIDECK_MODE=agent AND an explicit host id from the demo fleet. Impossible to enable by accident. Placeholder: `PIDECK_AGENT_FIXTURE=<demo-host-id>` |
| `PIDECK_AGENT_LOGS` | off | — | no | server/services/agent-logs/sources.ts | Remote logs: on = the hub's Logs tab shows this agent's logs (read-only, redacted on the agent). Off by default. On the hub itself: on = its Logs tab also shows the hub's own units and containers from the next two settings. Placeholder: `PIDECK_AGENT_LOGS=on` |
| `PIDECK_AGENT_JOURNAL_UNITS` | — | — | no | server/services/agent-logs/sources.ts | journald units as log sources (user:<unit> for user units), comma-separated. Hub and agents. Placeholder: `PIDECK_AGENT_JOURNAL_UNITS=pideck-agent` |
| `PIDECK_AGENT_DOCKER_LOGS` | off | — | no | server/services/agent-logs/sources.ts | Every Docker container's logs via the Engine API (two read-only calls only). Hub and agents. Placeholder: `PIDECK_AGENT_DOCKER_LOGS=on` |
| `PIDECK_AGENT_DOCKER_SOCKET` | /var/run/docker.sock | — | no | server/services/agent-logs/sources.ts | Docker socket path for log reads. Hub and agents. Placeholder: `PIDECK_AGENT_DOCKER_SOCKET=/var/run/docker.sock` |
| `PIDECK_DISK_MOUNT` | / | — | no | server/config.ts:diskMount | Mount point whose usage the hub samples for this host (overview tile, history). Must be an absolute path without "..". On a Synology use /volume1 (/ is DSM's small system partition). Hub or agent. Placeholder: `PIDECK_DISK_MOUNT=/volume1` |
| `PIDECK_SERVICES` | — | — | no | server/services/systemd.ts | Units shown in the Apps tab and watched for alerts, comma-separated; user:<unit> for the user manager, optional Label=<unit>. Invalid names are skipped with a warning. Placeholder: `PIDECK_SERVICES=nginx,ssh,Database=postgresql@18-main,user:syncthing` |
| `PIDECK_SERVICES_FAILED` | on | — | no | server/services/systemd.ts | Also list every failed unit (shown, never alerting). Placeholder: `PIDECK_SERVICES_FAILED=off` |
| `PIDECK_SERVICE_ALERT_MINUTES` | 3 (1–1440) | — | no | server/config.ts:serviceAlertMinutes | Hub: minutes a listed unit may be down before its alert opens. Placeholder: `PIDECK_SERVICE_ALERT_MINUTES=3` |
| `PIDECK_SAMPLER` | on | — | no | server/services/sampler.ts | off = no 60s history/alert sampler for any host (also off when NODE_ENV=test). Placeholder: `PIDECK_SAMPLER=off` |
| `PIDECK_HISTORY_HOURS` | 24 (1–168) | — | no | server/config.ts:historyHours | Hours of per-host history the hub keeps. Bad values fall back to the default with a warning. Placeholder: `PIDECK_HISTORY_HOURS=24` |
| `PIDECK_ALERT_DAYS` | 365 (1–3650) | — | no | server/config.ts:alertDays | Days a resolved alert stays in the alert history. Placeholder: `PIDECK_ALERT_DAYS=365` |
| `PIDECK_AUDIT_DAYS` | 365 (1–3650) | — | no | server/config.ts:auditDays | Days the audit log is kept. Placeholder: `PIDECK_AUDIT_DAYS=365` |
| `PIDECK_ROLLUP_DAYS` | 90 (1–365) | — | no | server/config.ts:rollupDays | Days of hourly metric rollups kept per host for the 7d/30d/90d charts. Placeholder: `PIDECK_ROLLUP_DAYS=90` |
| `PIDECK_SESSION_MAX_DAYS` | 30 | — | no | server/session-policy.ts | Days a sign-in lasts at most, however active the tab (the 24-hour idle limit applies too). Placeholder: `PIDECK_SESSION_MAX_DAYS=30` |
| `PIDECK_OFFLINE_ALERT_MINUTES` | 5 (1–1440) | — | no | server/config.ts:offlineAlertMinutes | Minutes an agent must fail every poll before its "offline" alert opens. A wrong token or an agent < 2.5 is never "offline". Placeholder: `PIDECK_OFFLINE_ALERT_MINUTES=5` |
| `PIDECK_NOTIFY_ALLOW_PRIVATE` | 0 | — | no | server/services/notifications/egress.ts | Set to 1 to permit self-hosted RFC1918 / IPv6 ULA notification receivers (e.g. a LAN ntfy server or Uptime Kuma at its LAN address). Default: webhook/ntfy/Kuma targets must be HTTPS and resolve to public IPs (DNS-pinned SSRF guard; loopback and link-local/metadata are always blocked). Placeholder: `PIDECK_NOTIFY_ALLOW_PRIVATE=0` |
| `PIDECK_NOTIFY_ALLOW_LOOPBACK` | 0 | — | no | server/services/notifications/egress.ts | Test-only: 1 allows loopback receivers, and only when PIDECK_NOTIFY_ALLOW_PRIVATE=1 is also set. Never enabled in production Dockerfile/compose/.env.example. Placeholder: `PIDECK_NOTIFY_ALLOW_LOOPBACK=1` |
| `PIDECK_DISABLE_SYSTEM_UPDATE` | 0 | — | no | server/routes/system-update.ts | 1 = POST /api/system/update is a 409 no-op (E2E runs set this). Placeholder: `PIDECK_DISABLE_SYSTEM_UPDATE=1` |
| `PIDECK_DOCKER_SOCKET` | /var/run/docker.sock | — | no | server/routes/docker.ts | Hub Docker socket path (dockerode). Placeholder: `PIDECK_DOCKER_SOCKET=/var/run/docker.sock` |
| `PIDECK_CONTAINER` | auto | — | no | server/services/host-view.ts | 1 = running inside a container (host-view hints). Placeholder: `PIDECK_CONTAINER=1` |
| `PIDECK_HOSTNAME` | — | — | no | server/services/host-view.ts | Override the reported host name (tests). Placeholder: `PIDECK_HOSTNAME=hub` |
| `PIDECK_HOST_ETC` | /etc | — | no | server/services/host-view.ts | Override the /etc path used for host detection (tests/Docker). Placeholder: `PIDECK_HOST_ETC=/host/etc` |
| `PIDECK_NO_DB_BACKUP` | 0 | — | no | scripts/install.sh | Installer only (shell environment): 1 skips the pg_dump -Fc backup before migrations (= --no-db-backup). Placeholder: `PIDECK_NO_DB_BACKUP=1` |
| `PIDECK_CHECK_LOGIN_FILE` | — | — | yes | scripts/install.sh | 0600 file with the admin password; makes --check-login test the login without a prompt. Placeholder: `PIDECK_CHECK_LOGIN_FILE=/path/to/password-file` |
| `PIDECK_TEST_PG_URL` | — | — | yes | tests (vitest setup) | Tests only: admin PostgreSQL URL; runs the *.db.test.ts suites. Placeholder: `PIDECK_TEST_PG_URL=postgresql://postgres@127.0.0.1:5432/postgres` |
| `HOME` | os.homedir() | — | no | server/config.ts | User home; base for the PIDECK_LOGS_DIR / PM2_LOGS_DIR defaults. Placeholder: `HOME=/home/you` |

## Dynamically keyed variables

Per-host variables use the host id upper-cased with `-` → `_`:

- `PIDECK_HOST_TOKEN_<ID>` — the agent token for that host (secret, 16–512 printable chars).
- `PIDECK_HOST_TIMEOUT_<ID>` — per-host proxy timeout in seconds, 1–9 (default 5).

