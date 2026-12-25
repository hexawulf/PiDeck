# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `4.2.x` | Yes (current release line) |
| `4.1.x`, `4.0.x`, `3.x` | Security fixes |
| `< 3.0.0` | No |

## Reporting a Vulnerability

Do not publish vulnerability details in a public issue. Use GitHub's private vulnerability reporting (**Security** tab → **Report a vulnerability**), or open an issue requesting a private channel without including exploit details.

Include the PiDeck version (shown in the About dialog), impact, and reproduction steps. Confirmed vulnerabilities are fixed in a patch release and credited in `CHANGELOG.md` unless you request anonymity.

## Scope

Priority security surfaces:

- Authentication, session lifetime, or CSRF bypass on any `/api` route;
- SSRF or DNS-rebinding bypass in alert notification delivery (`server/services/notifications/egress.ts`);
- Secret leakage in API responses, logs, notification delivery logs, or diagnostic bundles;
- Command or argument injection in Docker, PM2, cron, systemd, or system update handlers;
- Path traversal or symlink escape in local or remote log readers;
- Remote agent auth bypass, mutation exposure, or database leakage in `PIDECK_MODE=agent`.

Out of scope: attacks requiring prior operator shell/admin login, or running over plain HTTP (`PIDECK_INSECURE_HTTP=1` / `--lan-http`) on an untrusted network.

## Security Architecture & Hardening

- **Authentication & CSRF**: Every `/api` endpoint except `/api/health`, `/api/auth/login`, `/api/auth/firebase-login`, `/api/auth/logout`, and `/api/auth/me` sits behind a fail-closed `requireAuth` barrier. Cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` by default. Production requires a non-placeholder `SESSION_SECRET` ≥ 32 chars and refuses auto-seeding `admin`/`admin`. State-changing requests require JSON and same-origin verification (`server/middleware/sameOrigin.ts`).
- **Notification Egress (SSRF Guard)**: Webhook, `ntfy` and Uptime Kuma push URLs require HTTPS by default (a Kuma push token is moved out of the URL into the masked channel secret), reject embedded credentials, resolve DNS once, validate every resolved IP against blocklists (loopback, link-local / cloud metadata `169.254.0.0/16` & `fe80::/10`, IPv4-mapped/NAT64/6to4 IPv6 encodings, RFC1918, ULA), connect directly to the pinned IP (preventing DNS rebinding), block all `3xx` redirects, enforce a 5s timeout, and cap response reads at 4 KiB. Private RFC1918/ULA receivers require explicit `PIDECK_NOTIFY_ALLOW_PRIVATE=1`. Channel secrets are never returned by APIs, never logged, and scrubbed from delivery errors and diagnostic bundles.
- **Read-Only Agents**: `PIDECK_MODE=agent` is DB-free (enforced by ESLint + unit tests), validates bearer tokens against SHA-256 digests with `timingSafeEqual`, restricts routes to an explicit `GET` allowlist (`server/agent-api.ts`), and redacts secrets before log lines leave the host.
- **Container & Supply Chain**: Official multi-arch Docker images (`0xwulf/pideck`) run non-root (`UID 10001`) under `tini` with `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges: true`, digest-pinned base images, stripped package managers, Trivy `CRITICAL,HIGH` gates on both `amd64` and `arm64` prior to registry push, SPDX SBOMs, `SHA256SUMS`, and GitHub build provenance attestations.
