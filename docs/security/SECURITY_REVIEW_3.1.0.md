# PiDeck 3.1.0 Security Self-Review Addendum

**Date:** 2026-12-05
**Scope:** Delta review of all new attack surfaces introduced in `3.1.0` (`origin/main..integration/champion-3.1.0`), building on `SECURITY_AUDIT_2026-11-26.md` and `SECURITY_AUDIT_2026-11-29.md`.
**Reviewer:** Automated pre-release review (verified by unit, DB, container, Trivy, and Playwright suites; awaiting operator audit before merge/publish).

---

## 1. Threat Model & Surface Review

### 1.1 Alert Notification Egress (`server/services/notifications/egress.ts`, `adapters.ts`, `dispatcher.ts`, `routes/notifications.ts`)

| Threat | Mitigation Implemented | Verification |
|---|---|---|
| **SSRF to loopback / cloud metadata / link-local** | `classifyIp()` & `isIpAllowed()` classify IPv4, IPv6, IPv4-mapped IPv6 (`::ffff:a.b.c.d`, `::ffff:7f00:1`), IPv4-compatible IPv6, NAT64 (`64:ff9b::/96`), and 6to4 (`2002::/16`). Blocks `127.0.0.0/8`, `::1`, `169.254.0.0/16`, `fe80::/10`, `0.0.0.0/8`, `::`, `100.64.0.0/10`, multicast, and reserved ranges unconditionally. RFC1918 and IPv6 ULA (`fc00::/7`) are blocked unless `PIDECK_NOTIFY_ALLOW_PRIVATE=1` is explicitly set. Plain HTTP is forbidden on public targets; URLs with embedded `user:pass@` credentials are rejected. | `tests/unit/notifications.test.ts` (IPv4/IPv6/mapped/NAT64 matrix); `tests/e2e/notifications.spec.ts` (`http://169.254.169.254/latest/meta-data/` blocked inline). |
| **DNS rebinding (TOCTOU between validation and connect)** | `resolveAndValidateEgress()` resolves `dns.lookup(hostname, { all: true, verbatim: true })` **once**, validates **every** returned A/AAAA record (any blocked IP fails the entire call), and passes a custom `lookup` callback to `http.request`/`https.request` pinning the validated IP directly while preserving `Host` header and TLS SNI (`servername`). | `tests/unit/notifications.test.ts` asserts `lookupAll` is called exactly once and mixed public+metadata answers are rejected. |
| **Open redirect to internal targets** | Node's `http`/`https` client never follows redirects; any `3xx` response is treated as a policy-blocked failure (`retryable: false`). | `tests/unit/notifications.test.ts` proves a `302 -> /secret` target is never followed. |
| **Slowloris / giant upstream responses / notification floods** | 5s socket timeout, 4 KiB response read cap (response stream destroyed at cap), max 3 attempts on 5xx/429/network error (0 retry on 4xx or SSRF blocks), per-channel sliding-window rate limit (10/min), per-`(channelId, alertId, event)` deduplication, quiet-window suppression, max 20 channels, and 50-row retention cap per channel. | `tests/unit/notifications.test.ts` and `tests/unit/notifications.db.test.ts`. |
| **Secret leakage in API, logs, errors, or diagnostic bundles** | `toChannelView()` exposes only `hasSecret: boolean`, never raw secrets. `scrubNotificationError()` strips the channel secret and runs `redactLine()` before storing delivery errors or logging warnings. Diagnostic bundle canary tests extended with `WEBHOOK_SECRET` and `ntfy_token`. | `tests/unit/notifications.test.ts`, `tests/unit/notifications.db.test.ts`, `tests/unit/diagnostic-bundle.test.ts`, `tests/e2e/notifications.spec.ts`. |
| **E2E loopback test flag boundary** | `PIDECK_NOTIFY_ALLOW_LOOPBACK=1` only takes effect when `PIDECK_NOTIFY_ALLOW_PRIVATE=1` is ALSO set; neither is enabled in production `Dockerfile`, `compose.yaml`, or `.env.example` (only inside `scripts/e2e-server.sh` for the local throwaway receiver). | `server/services/notifications/egress.ts:notifyEgressOptions()`, `tests/unit/notifications.test.ts`. |

### 1.2 Container Image & Fixture Agents (`Dockerfile`, `compose*.yaml`, `docker/entrypoint.sh`, `server/agent.ts`)

| Threat | Mitigation Implemented | Verification |
|---|---|---|
| **Root container / privilege escalation / writable rootfs** | Runs as non-root `UID 10001` under `/usr/bin/tini`. Compose stacks enforce `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges: true`, loopback port binding (`127.0.0.1:5006`), and zero `docker.sock` mounts. | `Dockerfile`, `compose.yaml`, `compose.demo.yaml`, `compose.host.yaml`; live `compose.demo.yaml` boot verified healthy. |
| **Base-image / supply-chain drift & runtime package managers** | Base images pinned by SHA-256 digest (`node:22-bookworm-slim@sha256:be979e55...`, `postgres:18-alpine@sha256:0115267a...`). `APT_REFRESH=${{ github.run_id }}` busts stale OS security-update cache layers in CI/release. `npm`, `corepack`, and `yarn` are stripped from the runtime stage. | `tests/unit/release-workflow.test.ts`; local Trivy scan (`--severity CRITICAL,HIGH --ignore-unfixed --exit-code 1`) returned **0 findings (`TRIVY_RC=0`)**. |
| **Default or persisted bootstrap credentials** | `scripts/docker-bootstrap-admin.mjs` generates a 192-bit random initial admin password only when `users` is empty, hashes with bcrypt (`cost 12`), and prints the password once to stdout without writing plaintext to disk. | Verified on live `compose.demo.yaml` boot. |
| **Synthetic fixture agent mistaken for real host** | `PIDECK_AGENT_FIXTURE` requires `PIDECK_MODE=agent` + valid SHA-256 bearer token auth (never disables auth), logs a loud startup banner, returns `fixture: true` in `/api/agent/info`, and renders a visible `synthetic` badge in `/hosts` and `HostSwitcher`. | `tests/unit/fixture-agent.test.ts`, live `compose.demo.yaml` screenshot. |

### 1.3 Interactive In-Browser Demo (`/demo`, `shared/demo-fleet/`, `client/src/demo/demo-adapter.ts`)

| Threat | Mitigation Implemented | Verification |
|---|---|---|
| **Session / preference cross-contamination** | `/demo` uses its own `QueryClient`, isolates all `localStorage` keys under `pideck.demo.*`, intercepts every `clientFetch` call in-browser, never loads Firebase, and never sends cookies or `/api/*` requests. Mutations toast `"Demo is read-only"` without calling the server. | `tests/e2e/demo.spec.ts` asserts **0 `/api/*` requests** across all tabs/actions and proves two-context signed-in session & `pideck:prefs:v1` isolation. |

### 1.4 90-Day Hourly Rollups (`server/services/rollups.ts`, `migrations/0006_history_rollups.sql`)

| Threat | Mitigation Implemented | Verification |
|---|---|---|
| **SQL injection / unbounded range queries / timezone skew** | Parameterized Drizzle/SQL queries only; `range` strictly validated against `RANGES_MS` allowlist (`isRangeId`); `host` checked against configured hosts; UTC boundaries computed with `date_trunc('hour', ("timestamp" AT TIME ZONE 'UTC'), 'UTC')` and `EXPLAIN (ANALYZE)` verified index scan on `historical_rollups_host_hour_uniq` (~2.5 ms on 15,120 rows). | `tests/unit/rollups.db.test.ts` (under `TimeZone=Asia/Taipei`), `tests/unit/history-ranges.test.ts`, `tests/e2e/hosts-h2.spec.ts`. |

### 1.5 Architectural Boundaries & Public Leak Hygiene

- **ESLint import boundaries** (`eslint.config.js`): enforces `client/src ↛ server`, `shared ↛ client/server`, and `agent ↛ db/storage/runtime/drizzle-orm/pg/postgres`.
- **Public leak guard** (`scripts/check-public-leaks.sh` + CI step + `tests/unit/public-leaks.test.ts`): scans all 411+ tracked files for private LAN IP ranges, personal `/home/<user>` paths, and non-allowlisted emails. Full diff `origin/main..integration/champion-3.1.0` verified **0 leaks** and **100% GPG-signed commits**.
- **Production dependency audit**: `npm audit --omit=dev --audit-level=high` reports **0 high/critical vulnerabilities** after upgrading `postgres@^4.2.0`, `dockerode@^5.0.1`, and minor/patch packages.

---

## 2. Residual Notes & Accepted Operational Tradeoffs

1. **Optional `PIDECK_NOTIFY_ALLOW_PRIVATE=1`**: Operators hosting a LAN `ntfy` or webhook receiver on RFC1918/ULA must explicitly opt in. Even when enabled, loopback (`127.0.0.0/8`, `::1`) and link-local/cloud metadata (`169.254.0.0/16`, `fe80::/10`) remain blocked.
2. **Docker `compose.host.yaml` mounts `/proc` and `/sys` read-only**: Required only when monitoring the host OS from inside a container; the container remains unprivileged (`read_only: true`, `cap_drop: [ALL]`, UID `10001`).
3. **Production `npm audit` low advisory**: One transitive low-severity advisory remains in dev/optional toolchain (`npm audit --omit=dev --audit-level=high` = 0 findings).

**Verdict:** No open Critical or High security findings in the 3.1.0 delta.
