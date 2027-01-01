# Security Audit — PiDeck — 2026-12-23

## 1. Executive summary

**Overall risk: low to moderate.** The audit covered PiDeck 4.0.4 (`610b325`). It found no critical or high issue: no way around the sign-in and no script injection. The nine medium findings are about availability and trust. A hostile agent or log line could stop the hub or its alerts, the login limits could be avoided over IPv6 or by going around the CDN, and a release tag was not tied to `main`.

This branch fixes eight of the nine medium findings and the repository part of the ninth. Most low findings are fixed too; the rest need a decision, a setting or a migration step.

**Top three risks, before the fixes**

1. One agent with bad data could stop history and alerts for every host (API-003), end the hub process (API-002), or use up the notifications of the others (LOGIC-002).
2. A log filter or crafted log lines could block the hub for seconds or longer (INJECTION-001, INJECTION-003).
3. The login limits could be avoided with many IPv6 addresses or a made-up proxy header (API-005, AUTHN-002).

**Manual actions required**

- **ROTATE REQUIRED (SECRETS-004):** if the old password literal in git history is still used anywhere, change it.
- **CICD-001:** let only the administrator create `v*` tags, and require a reviewer on the `release` environment.
- **CICD-008, CICD-009:** make `secret-scan` a required check, enable immutable releases, and require SHA-pinned actions.
- **AUTHN-002:** when the hub is behind Cloudflare, let the origin accept web traffic from Cloudflare only.
- **INFRA-002:** run the installer with `--sudoers` again on hosts that use it.
- **SECRETS-001:** decide whether the host details that stay in git history matter.


### Findings count

| Severity | Confirmed | Fixed | Partly fixed | Deferred / manual | Reported only |
|---|---:|---:|---:|---:|---:|
| Critical | 0 | 0 | 0 | 0 | 0 |
| High | 0 | 0 | 0 | 0 | 0 |
| Medium | 9 | 8 | 1 | 0 | 0 |
| Low | 31 | 24 | 3 | 4 | 0 |
| Info | 22 | 2 | 0 | 1 | 19 |

78 raw findings from 8 auditors became 61 after merging duplicates; 3 were added by the verifier; 2 were rejected.


## 2. Scope and method

- **Audited:** commit `610b325` (v4.0.4), the whole repository, with most attention on code added since 3.1.0: the live channel, the static file server, notifications, log redaction, session handling and the release workflow.
- **Method:** eight auditors in parallel, one or two layers each: authentication and sessions; authorization and cryptography; injection; web and SSRF; API and availability; business logic and logging; CI/CD, dependencies and secrets; infrastructure and containers. A separate verifier then checked every finding against the code, with probes on a local build where that was possible.
- **Skipped:** LLM features and Kubernetes or Terraform, because the repository has none.
- **Not in scope:** deployed sites and hosts. Nothing was sent to a live PiDeck.
- **Limits:** Google sign-in was not tried with a real account. The new release workflow was run in parts (tag check on the real v4.0.4 commit, image steps against a local registry); the first real tag is its first full run.

## 3. Architecture and trust boundaries

```mermaid
flowchart LR
  B[Browser of the admin] -->|HTTPS, session cookie| P[Reverse proxy / CDN]
  P -->|HTTP on loopback| H[PiDeck hub]
  H -->|SQL| D[(PostgreSQL)]
  H -->|GET, bearer token| A[Read-only agents]
  H -->|HTTPS, egress guard| N[Webhook, ntfy, Uptime Kuma]
  H -->|sudo -n, fixed commands| R[Host tools]
  A -->|metrics, names, log lines| H
  G[GitHub Actions] -->|attested archive and image| U[Self-hosted installs]
```

Untrusted input enters from the internet (sign-in, static files, CSP reports), from every agent, from log lines and names on monitored hosts, and through the release pipeline. Privileged actions are container, pm2 and cron control, the system update, and sending notifications. There is one admin role.


## 4. Findings

### [MEDIUM] API-001 — Unauthenticated malformed requests write unlimited error logs (up to 11x amplification)

- **Location:** `server/middleware/errorHandler.ts:8-20`, `server/hub.ts:52`, `server/routes/auth.ts:280-296`
- **Class:** CWE-770, A04:2021 · **also reported as:** LOGIC-007, LOGGING-003
- **Evidence:**

  ```text
  logError: (err) => console.error(err)   // also for every 4xx; body-parser errors carry err.body
  app.use(express.json());                // before auth, on every path
  ```
- **What was done:** A bad request writes at most one short line, never its body, under a shared budget; the same for refused cross-origin requests.
- **Status:** Fixed in `377b10a`

### [MEDIUM] API-002 — A malicious agent crashes the hub with deeply nested JSON over the live stream

- **Location:** `server/services/live-channel.ts:92-129`, `server/hosts.ts:154-168`, `server/services/live-channel.ts:92, 96-128`, `server/hosts.ts:152-161`
- **Class:** CWE-248, A04:2021 · **also reported as:** INJECTION-002
- **Evidence:**

  ```text
      } finally { clearTimeout(guard); }
      const data = JSON.stringify({ t: feed.topic, s: answer.status, b: answer.body ?? null });  // outside try
  ...
  feed.timer = setTimeout(() => (feed.subs.size ? void run(feed) : drop(feed)), ...)
  ```
- **What was done:** Encoding errors on the live channel are caught, and agent answers nested deeper than 32 levels are refused.
- **Status:** Fixed in `f8495fa`

### [MEDIUM] API-003 — One agent with an invalid value stops alerts and history for the whole fleet

- **Location:** `server/services/sampler.ts:334-350`, `server/services/counters.ts:134-148`, `server/hosts.ts:185-196`, `server/services/fleet-inventory.ts:39-55`, `server/services/sampler.ts:314-355`, `server/services/systemd.ts:318-322`
- **Class:** CWE-20, A04:2021 · **also reported as:** LOGIC-001
- **Evidence:**

  ```text
  await history.insert(points);                 // one multi-row INSERT, integer columns
  ...
  await recordInventorySnapshots(inventory, ...); // one multi-row INSERT, text columns
  for (const p of polls) await evaluateAlerts(p, t, policy);  // never reached
  // isRawCounters: memory.percentage only needs >= 0; version/os/kernel are only .slice()d
  ```
- **What was done:** History, inventory and alerts are stored and evaluated per host; numbers from agents are checked against their range. Failures are reported once the other hosts are done.
- **Status:** Fixed in `fc667ea`

### [MEDIUM] API-005 — Login limits count full IPv6 addresses, so one /64 has unlimited attempts and can stall the thread pool

- **Location:** `server/middleware/rateLimitLogin.ts:15-27`, `server/middleware/rateLimitLogin.ts:50-76`, `server/services/login-lockout.ts:34-68`, `server/middleware/rateLimitLogin.ts:16-27`, `server/middleware/rateLimitLogin.ts:50-80`, `server/routes/auth.ts:150-175`
- **Class:** CWE-307, A07:2021 · **also reported as:** AUTHN-001
- **Evidence:**

  ```text
  if (trimmed && net.isIP(trimmed) !== 0) return trimmed;
  return req.ip || 'unknown';     // the only key of both limiters; no global budget
  ```
- **What was done:** IPv6 clients are counted per /64, and at most three password checks run at once (others get 429). Tested against the real login route with 20 parallel sign-ins from different addresses.
- **Status:** Fixed in `22a9ff8`

### [MEDIUM] AUTHN-002 — PIDECK_CLOUDFLARE=1 trusts CF-Connecting-IP from any peer, so direct-to-origin clients evade the login limits or lock out the admin

- **Location:** `server/middleware/rateLimitLogin.ts:20-26`, `server/config.ts:128-136`, `docs/INSTALL.md:172-177`, `server/middleware/rateLimitLogin.ts:16-28`, `deploy/nginx/pideck.conf.example:47-56`, `docs/INSTALL.md:172-176`
- **Class:** CWE-348, A07:2021 · **also reported as:** INFRA-006
- **Evidence:**

  ```text
  `if (trustCloudflare(env)) { const cf = req.headers['cf-connecting-ip']; ... return trimmed; }` never checks that the proxy's peer (req.ip) is a Cloudflare address. The docs do not say the origin must accept Cloudflare only, and the example nginx config passes the header through. Probe: probes/authn/p1.ts (real auth routes, limiter and lockout; stubbed users table, in-memory session store). D: one non-Cloudflare peer with a new forged header per request -> 200x 401, 0x 403/429. D2: 5 forged failures for a victim address -> the victim's correct password got 403.
  ```
- **What was done:** The header counts only when the request reached the proxy from a Cloudflare range or a local tunnel. **Operator:** the origin should also accept web traffic from Cloudflare only.
- **Status:** Fixed in `22a9ff8`

### [MEDIUM] CICD-001 — A v* tag on any commit publishes an attested release and Docker image, with no main-ancestry, CI or approval check

- **Location:** `.github/workflows/release.yml:3-5`, `.github/workflows/release.yml:14-68`, `.github/workflows/release.yml:184-255`
- **Class:** CWE-862, A08:2021
- **What was done:** A first job checks main ancestry, version and CI. It catches mistakes only, because a tag can carry its own workflow file. **Operator:** restrict who can create `v*` tags and require a reviewer on the `release` environment.
- **Status:** Partly fixed (repository settings are open) in `2adf0c2`

### [MEDIUM] INJECTION-001 — Log filter regex screening ignores bounded and optional repeats: one short regex hangs the hub, and a crafted /logs link can carry it

- **Location:** `server/services/log-filter.ts:34, 100-123, 125-147`, `server/routes/hostLogs.ts:280-301`, `client/src/components/logview/use-local-logs.ts:124-133`, `client/src/components/remote-logs.tsx:139-157`
- **Class:** CWE-1333, A03:2021
- **Evidence:**

  ```text
  hasNestedQuantifier() only counts *, + and {n,} in unboundedAtoms; {0,99} (<= MAX_BOUNDED_REPEAT 100) and ? are never counted, however many follow each other:
    if (min > MAX_BOUNDED_REPEAT || (max !== undefined && max > MAX_BOUNDED_REPEAT)) return true;
    ...
    if (unboundedAtoms.length >= 3) return true;
  Probe (lineFilter, one ordinary 88-character access-log line): '.{0,99}' x3 + '~' = 84 ms; x4 = 1.6 s; x5 (36 characters) = 26.6 s. The 100-character cap allows about x14. Through the real hostLogs router, x4 on a one-line log blocked the event loop for 1.5 s. The client takes the filter fro
  ```
- **What was done:** Filters run with a 250 ms limit that also interrupts a regular expression in progress (Node 22, 24 and 26).
- **Status:** Fixed in `d7b5fb2`

### [MEDIUM] INJECTION-003 — The multi-line private key scan added in 4.0.4 rescans 400 lines per END marker: hostile access-log lines block the hub for seconds on each read

- **Location:** `server/services/agent-logs/redact.ts:92-98, 117-123`, `server/routes/hostLogs.ts:294-299`
- **Class:** CWE-407, A04:2021
- **Evidence:**

  ```text
  For every line that has an END marker and no BEGIN marker, the scan walks back up to MAX_PEM_LINES lines, and it does so again for the next line:
    for (let k = i - 2; k >= 0 && i - k <= MAX_PEM_LINES && PEM_FULL_LINE.test(lines[k]); k--) body.add(k);
  PEM_FULL_LINE is /[A-Za-z0-9+/=]{60,}/, which also reads the whole run each time. redactLines() alone: 5000 lines with 250/500/1000 base64 characters = 0.7/1.4/2.7 s. Through the real hostLogs router: 5000 hostile lines blocked the event loop for 3.9 s, against 75 ms for the same log without the marker; 1000 lines (the default tail) of 1.9 kB blo
  ```
- **What was done:** The backward search stops at a line that is already marked. 5,000 hostile lines: 2.7 s before, under 0.5 s now. This was a regression of 4.0.4.
- **Status:** Fixed in `765dcab`

### [MEDIUM] LOGIC-002 — An agent can use up the per-channel notification budget so another host's alert is dropped and never retried

- **Location:** `server/services/notifications/dispatcher.ts:44-54`, `server/services/notifications/dispatcher.ts:103-117`, `server/services/notifications/store.ts:162-177`, `server/services/sampler.ts:241-261`
- **Class:** CWE-799, A04:2021
- **Evidence:**

  ```text
  if (!options.skipRateLimit && !allowChannelSend(channel.id, at.getTime())) {
    const row = await store.recordDelivery({ ... status: "rate_limited" ... });
    return { row, ok: false };   // no queue, no later retry
  }
  The limit (10/min) is per channel, not per host; an agent may report up to 500 listed units. Probe: probes/authz/flood.mts, 60 simulated minutes, 60 flapping units: 570 notifications sent, 0 for the other host, whose offline alert was recorded once as rate_limited and then pushed out of the 50-row delivery log.
  ```
- **What was done:** Every host has its own limit under a larger channel total. Messages that were limited or failed are kept (bounded per host) and tried again each minute, critical ones first, while the alert is open.
- **Status:** Fixed in `3060e7d`

### [LOW] API-004 — HTTP pipelining leaks file descriptors and memory in the static file server until the hub stops answering

- **Location:** `server/static.ts:133-146`, `server/static.ts:167-173`, `server/hub.ts:149-163`
- **Class:** CWE-772, A05:2021
- **Evidence:**

  ```text
  body.once("open", () => {
    if (res.destroyed) body.destroy();
    else pipeline(body, res, () => {});   // a queued (pipelined) response has no socket: no 'close', not destroyed
  });
  app.use(express.static(distPath, ...));   // same problem through `send`
  server.listen({ port: PORT, host: BIND }, ...); // no per-socket request limit, no idle timeout for stalled writes
  ```
- **What was done:** One request at a time per connection, at most 16 waiting. Tested with `/proc/self/fd` on Node 22, 24 and 26.
- **Status:** Fixed in `0f3ba46`

### [LOW] AUTHN-003 — Sessions are not tied to the credential: a login in flight survives a password change, and rotating APP_PASSWORD ends no session

- **Location:** `server/routes/auth.ts:93-131`, `server/routes/auth.ts:163-190`, `server/session-policy.ts:30-41`
- **Class:** CWE-613, A07:2021
- **Evidence:**

  ```text
  The change handler updates the hash, regenerates its own session, then runs `DELETE FROM user_sessions WHERE sid <> $1` once. A login that read the old hash earlier saves its session after that DELETE, and checkSession() has no password version to compare. Probe: probes/authn/p1.ts (real auth routes, limiter and lockout; stubbed users table, in-memory session store). E: in 6 of 6 trials, at least one old-password login sent during the change still reached a protected route afterwards. By code reading: APP_PASSWORD sessions carry no marker, so they stay valid after that password is rotated or r
  ```
- **What was done:** The hash is read again after the session is saved; sessions opened with `APP_PASSWORD` carry a keyed marker of it. Sessions from before the update stay valid.
- **Status:** Fixed in `fd1bf6b`

### [LOW] AUTHZ-001 — Masked notification secrets can be sent to a new URL: PUT keeps the stored secret when url or type changes

- **Location:** `server/routes/notifications.ts:101-127`, `server/services/notifications/adapters.ts:85-87`, `server/services/notifications/adapters.ts:135-139`, `server/routes/notifications.ts:95-134`, `SECURITY.md:33`, `server/routes/notifications.ts:107-127`, `server/services/notifications/adapters.ts:86`
- **Class:** CWE-522, A01:2021 · **also reported as:** CRYPTO-001, WEB-002
- **Evidence:**

  ```text
  if (parsed.data.url !== undefined) patch.url = parsed.data.url;
  // Preserve existing secret unless caller explicitly passed a new value or null/"".
  if (parsed.data.secret !== undefined) patch.secret = cleanSecret(parsed.data.secret);
  Probe: probes/authz/routes.mjs run against a local hub. After PUT {url: <sink>} and POST /test the sink received the stored ntfy bearer token, a webhook HMAC secret (after type webhook -> ntfy) and a Kuma push token (in the path).
  ```
- **What was done:** A change of server or type needs the secret again.
- **Status:** Fixed in `644975b`

### [LOW] CICD-002 — The Trivy-scanned image is not the image that is pushed: docker-publish rebuilds it

- **Location:** `.github/workflows/release.yml:106-137`, `.github/workflows/release.yml:230-248`, `Dockerfile:63-74`
- **Class:** CWE-367, A08:2021
- **Evidence:**

  ```text
  docker-scan builds archives with cache-from only (no cache-to), then docker-publish builds again with push: true; the Dockerfile runs apt-get update && apt-get upgrade. In the v4.0.4 run (51334220736) the apt step ran again in docker-publish (not CACHED). Scanned manifests: amd64 sha256:30f9fb20..., arm64 sha256:1e404e55...; pushed platform manifests: sha256:a5c8a965... and sha256:8d993f7c.... The pushed digests were never scanned.
  ```
- **What was done:** The image is pushed by digest, scanned, attested and then tagged. Tried against a local registry with amd64 and arm64: the tags have the scanned digest.
- **Status:** Fixed in `2adf0c2`

### [LOW] CICD-003 — The GitHub release is published before the vulnerability gate and stays public when the scan or image job fails

- **Location:** `.github/workflows/release.yml:15-68`, `.github/workflows/release.yml:70-76`, `.github/workflows/release.yml:184-187`
- **Class:** CWE-696, A08:2021
- **Evidence:**

  ```text
  The release job has no needs: and ends with gh release create; docker-scan runs in parallel; only docker-publish has needs: [release, docker-scan]. v4.0.4: release finished 12:39:09Z, docker-scan 12:41:47Z.
  ```
- **What was done:** The GitHub release is a draft that the last job publishes.
- **Status:** Fixed in `2adf0c2`

### [LOW] CICD-004 — Release job runs all build dependencies with contents: write, id-token: write and attestations: write

- **Location:** `.github/workflows/release.yml:18-42`, `.github/workflows/release.yml:54-68`
- **Class:** CWE-250, A08:2021
- **Evidence:**

  ```text
  permissions: contents: write / id-token: write / attestations: write are job-wide, and the same job runs npm install -g npm, npm ci and npm run build (vite, esbuild, tsx and plugins). The OIDC request variables are in the environment of every step of such a job.
  ```
- **What was done:** The build has read access only; the job that can write runs no project code.
- **Status:** Fixed in `2adf0c2`

### [LOW] CICD-005 — install.sh --update runs whatever is on the upstream branch head, without checking a release tag or signature

- **Location:** `scripts/install/update.sh:55-59`, `scripts/install/update.sh:12-21`, `docs/INSTALL.md:297-309`
- **Class:** CWE-494, A08:2021
- **What was done:** At first only the guide was changed. Since 4.2.1, `--update` installs only the newest release whose tag is signed with the key in the installed version, and agents with a prebuilt bundle have `--checkout-release` with the same check.
- **Status:** Fixed in 4.2.1 (2027-01-01). Rated High since then, because this code decides what runs with sudo; the counts above are those of the audit day.

### [LOW] CICD-007 — The public leak guard misses 10.x and 172.16-31.x addresses, quoted or bare home paths, and lines that also hold an allowed value

- **Location:** `scripts/check-public-leaks.sh:36-54`, `scripts/check-public-leaks.sh:103-115`, `scripts/check-public-leaks.sh:36-44`
- **Class:** CWE-200, A05:2021 · **also reported as:** SECRETS-002
- **What was done:** All private ranges, quoted and bare home paths, and every match on its own.
- **Status:** Fixed in `8c25c2a`

### [LOW] CICD-008 — The secret scan does not scan history, contrary to its name, and is not a required check

- **Location:** `.github/workflows/ci.yml:196-211`
- **Class:** CWE-693, A05:2021
- **What was done:** The step name is correct and a weekly job scans every commit (0 open hits). **Operator:** make `secret-scan` a required check.
- **Status:** Partly fixed (a repository setting is open) in `2fd5c0f`

### [LOW] CICD-009 — Repository settings do not enforce immutable releases or SHA-pinned actions

- **Location:** `.github/workflows/release.yml:64-68`
- **Class:** CWE-732, A05:2021
- **What was done:** Repository settings. Immutable releases work with the new draft step.
- **Status:** Manual action

### [LOW] CICD-010 — Dependabot has no docker ecosystem and no cooldown

- **Location:** `.github/dependabot.yml:4-39`, `Dockerfile:9`, `compose.yaml:56`, `compose.demo.yaml:57`, `.github/dependabot.yml:5-39`
- **Class:** CWE-1104, A06:2021 · **also reported as:** DEPS-002, DEPS-003
- **Evidence:**

  ```text
  Only npm and github-actions are configured. The Node base image and PostgreSQL images are pinned by digest, and nothing proposes a new digest. zizmor: dependabot-cooldown on both ecosystems (no cooldown key).
  ```
- **What was done:** Docker and Compose are covered, with a seven-day cooldown for normal updates.
- **Status:** Fixed in `b58774c`

### [LOW] CONTAINERS-001 — compose.yaml pins TRUST_PROXY=1, which cancels the safe default for plain-HTTP LAN mode: login rate limit and lockout can be bypassed with X-Forwarded-For

- **Location:** `compose.yaml:26-27`, `compose.yaml:33`, `docs/DOCKERHUB.md:108-109`, `docs/INSTALL.md:851`, `server/config.ts:119-126`
- **Class:** CWE-348, A05:2021
- **Evidence:**

  ```text
  compose.yaml:26-27
        PIDECK_INSECURE_HTTP: ${PIDECK_INSECURE_HTTP:-0}
        TRUST_PROXY: ${TRUST_PROXY:-1}
  server/config.ts: if (!v) return insecureHttp(env) ? false : 1;   // never reached: compose always sets a value
  Probe `docker compose config` with PIDECK_HOST_BIND=0.0.0.0 PIDECK_INSECURE_HTTP=1: host_ip 0.0.0.0, TRUST_PROXY "1".
  Probe with the repo's trustProxy() + createRateLimitLogin(), 50 POSTs, a new X-Forwarded-For each: TRUST_PROXY=1 -> 50x 401 (never limited); TRUST_PROXY unset -> 10x 401, 40x 429.
  ```
- **What was done:** The variable is empty by default, so PiDeck picks the safe value. Copies of the older example need the same change by hand.
- **Status:** Fixed in `68f131a`

### [LOW] CONTAINERS-002 — First-boot admin password stays in the container log, and PiDeck's own log redaction does not match the line

- **Location:** `scripts/docker-bootstrap-admin.mjs:31-35`, `server/services/agent-logs/redact.ts:55-64`, `docs/INSTALL.md:841`, `compose.yaml:49-53`
- **Class:** CWE-532, A09:2021
- **Evidence:**

  ```text
  console.log(`[pideck-entrypoint] Initial admin password (shown ONCE): ${password}`);
  Probe, redactLines() on that line with a fake password: text unchanged, count 0 (`password: x` is redacted; the " (shown ONCE)" between key and colon defeats the key-value rule).
  docs/INSTALL.md:841 says the password is "never persisted in plaintext", but the json-file driver writes it to disk and keeps it until rotation or container removal.
  ```
- **What was done:** The line has a form that is redacted, and the docs say how long it stays in the container log.
- **Status:** Fixed in `130d37b`

### [LOW] CONTAINERS-003 — The hub connects to PostgreSQL as a superuser in the compose stacks

- **Location:** `compose.yaml:24`, `compose.yaml:55-60`, `docs/DOCKERHUB.md:107-132`
- **Class:** CWE-250, A05:2021
- **What was done:** Needs a manual step on existing volumes, so it belongs in a release with a migration note.
- **Status:** Deferred: needs a migration step

### [LOW] GAP-001 — The printed database restore command puts DATABASE_URL, password included, on the pg_restore command line

- **Location:** `scripts/install/db.sh:107-111`, `docs/INSTALL.md:338-341`
- **Class:** CWE-214, A02:2021
- **Evidence:**

  ```text
  pg_restore --clean --if-exists --no-owner --dbname "$(sed -n 's/^DATABASE_URL=//p' .env)" <dump>
  ```
- **What was done:** New `db-restore` helper; the password is in no command line.
- **Status:** Fixed in `9f5c79e`

### [LOW] INFRA-001 — Update backup drops the database URL's TLS settings: pg_dump falls back to sslmode=prefer

- **Location:** `scripts/install-helper.mjs:140-162`, `scripts/install/db.sh:94-105`
- **Class:** CWE-319, A02:2021
- **Evidence:**

  ```text
  PGHOST: u.hostname || "localhost", PGPORT: u.port || "5432", PGUSER: ..., PGPASSWORD: ..., PGDATABASE: ...
  u.searchParams is never read, so sslmode, sslrootcert and similar are lost.
  Probe with a stub pg_dump and DATABASE_URL=postgres://u:p@db.example.org:5432/pideck?sslmode=verify-full&sslrootcert=/etc/ca.pem: pg_dump received only PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE; no PGSSLMODE, no PGSSLROOTCERT.
  ```
- **What was done:** All connection settings are passed as `PG*` variables; an unknown TLS setting stops the backup.
- **Status:** Fixed in `9f5c79e`

### [LOW] INFRA-002 — --sudoers writes a root rule for whatever smartctl, ufw or apt-get is first on the user's PATH, including user-writable files

- **Location:** `scripts/install/common.sh:96`, `scripts/install/hub.sh:225-229`, `scripts/install/hub.sh:225-234`
- **Class:** CWE-426, A05:2021 · **also reported as:** INJECTION-006
- **Evidence:**

  ```text
  tool_path() { command -v "$1" 2>/dev/null || { [ -x "/usr/sbin/$1" ] && ...
  smart="$(tool_path smartctl)"; ufw="$(tool_path ufw)"; apt="$(tool_path apt-get)"
  ... smart_line="$RUN_USER ALL=(root) NOPASSWD: $smart -a $nvme"
  Probe with a user-owned directory first on PATH: tool_path returned the user-owned smartctl and ufw. visudo -c checks only syntax, so it accepts them.
  ```
- **What was done:** Only tools in system directories that root alone can change get a rule. Existing rules are checked when the installer runs with `--sudoers` again.
- **Status:** Fixed in `eeb0df9`

### [LOW] INFRA-003 — The apt-get upgrade sudoers rule can give a root shell, although it is described as "exactly these commands, nothing else"

- **Location:** `deploy/sudoers.d/pideck.template:1-11`, `docs/INSTALL.md:234-255`, `server/services/system-update.ts:17-31`
- **Class:** CWE-250, A05:2021
- **What was done:** The template and INSTALL.md now say that the rule is close to root access. A root-owned wrapper would need every host to run the installer again.
- **Status:** Deferred: needs decision in `9cd6d73`

### [LOW] INFRA-004 — uninstall --purge leaves copies of every secret behind: .env.bak.* and the database dumps

- **Location:** `scripts/uninstall.sh:263-271`, `scripts/install/common.sh:64-70`, `scripts/install/db.sh:94-105`
- **Class:** CWE-459, A05:2021
- **Evidence:**

  ```text
  uninstall.sh:263  [ -e "$ENV_FILE" ] && run "delete $ENV_FILE" rm -f "$ENV_FILE"
  uninstall.sh:266  for d in "$HOME"/backups/pideck-dist-*; do
  install_file() writes $dest.bak.$TS for each .env change; db_backup() writes ~/backups/pideck-db-$TS.dump. Neither name occurs in uninstall.sh, not even with --purge-backups, and the closing message mentions only pideck-dist-*.
  ```
- **What was done:** `--purge` deletes the `.env` copies, `--purge-backups` the dumps; dumps that are kept are named.
- **Status:** Fixed in `eeb0df9`

### [LOW] INFRA-005 — A readable .env stays readable: the installer never tightens its mode, and backups copy the loose mode

- **Location:** `scripts/install/common.sh:68-71`, `scripts/install/hub.sh:151`, `compose.yaml:4`
- **Class:** CWE-732, A05:2021
- **Evidence:**

  ```text
  run "back up $dest" "${pre[@]}" cp -p "$dest" "$dest.bak.$TS"
  hub.sh:151  if [ ${#added[@]} -eq 0 ]; then ok ".env has every key (values untouched)"; return; fi
  compose.yaml:4  #   cp .env.example .env && nano .env
  Probe, install_file on a 0644 .env: the new .env is 0600, .env.bak.t1 is 0644 with the old secrets.
  ```
- **What was done:** `.env` and its backups become 0600.
- **Status:** Fixed in `eeb0df9`

### [LOW] INFRA-007 — The installer and --update run npm lifecycle scripts on the host; CI and the Docker build disable them

- **Location:** `scripts/install/hub.sh:158-161`, `scripts/install/update.sh:59-81`, `.github/workflows/ci.yml:54-55`, `Dockerfile:22-23`, `scripts/install/update.sh:59`
- **Class:** CWE-829, A08:2021 · **also reported as:** CICD-006, DEPS-001
- **Evidence:**

  ```text
  deps() { step "Dependencies"; qrun "npm ci" npm ci --no-audit --no-fund; }
  Every npm ci in .github/workflows and in the Dockerfile has --ignore-scripts. The Dockerfile shows that the build and the bcrypt addon work without them.
  ```
- **What was done:** `npm ci --ignore-scripts`; only bcrypt is built, and only without a prebuilt binary.
- **Status:** Fixed in `eeb0df9`

### [LOW] INJECTION-004 — Redaction leaves the secret in place for formats it promises to cover: header arrays, Digest, redis://:password@, escaped JSON, special characters in passwords

- **Location:** `server/services/agent-logs/redact.ts:27-67`, `docs/INSTALL.md:664-670`
- **Class:** CWE-532, A09:2021
- **Evidence:**

  ```text
  INSTALL.md promises Authorization header values, values of keys ending in password/token/secret (quoted values whole) and the password in scheme://user:password@host. Probe output of redactLine() with the marker S3CRETvalue:
    'set-cookie': [ 'sid=S3CRETvalue' ]      -> 'set-cookie': [REDACTED]'sid=S3CRETvalue...
    {"Authorization":["Basic S3CRETvalue"]} -> {"Authorization":[REDACTED]"Basic S3CRETvalue"]}
    Authorization: Digest username="u", ... response="S3CRETvalue" -> only the part before the first quote is replaced
    redis://:S3CRETvalue@cache:6379/0        -> unchanged
    postgres://app:p
  ```
- **What was done:** Covered, with the reported cases and time tests on repeated input.
- **Status:** Fixed in `6b954b0`

### [LOW] INJECTION-005 — Common credential formats are not redacted: AWS secret keys, DB_PASS/Pwd, tokens in URLs, bare JWT and provider tokens, PGP private keys

- **Location:** `server/services/agent-logs/redact.ts:58-59, 90-98`
- **Class:** CWE-532, A09:2021
- **Evidence:**

  ```text
  The key list has password|passwd|passphrase|token|secret|api_key|private_key|session_id, and the key must end there. Probe: all of these came back unchanged: AWS_SECRET_ACCESS_KEY=..., {"secretAccessKey":"..."}, DB_PASS=..., Pwd=...;, encryption_key=..., client-key-data: ..., https://<token>@github.com/..., https://api.telegram.org/bot<id>:<token>/sendMessage, https://hooks.slack.com/services/..., X-Amz-Signature=..., a bare JWT, a bare ghp_ token. The PEM pattern ends in 'PRIVATE KEY-----', so a 'BEGIN PGP PRIVATE KEY BLOCK' and its body also pass.
  ```
- **What was done:** Covered. Redaction stays a safety net, not a guarantee.
- **Status:** Fixed in `6b954b0`

### [LOW] LOGGING-001 — Notification, alert-policy, quiet-window and diagnostic actions leave no audit entry

- **Location:** `server/routes/notifications.ts:55-162`, `server/routes/alert-policies.ts:12-36`, `server/routes/diagnostics.ts:40-64`, `server/routes/notifications.ts:55-160`
- **Class:** CWE-778, A09:2021 · **also reported as:** LOGIC-005
- **Evidence:**

  ```text
  app.put("/api/notifications/channels/:id", requireAuth, async (req, res) => { ... res.json({ channel: toChannelView(updated) }); // no [audit] line
  app.put("/api/alert-policies", ...) ; app.post("/api/quiet-windows", ...) // same
  ```
- **What was done:** Audit lines name the action, id, fields, user and address, never the URL or the secret.
- **Status:** Fixed in `07ecc01`

### [LOW] LOGGING-002 — Agent-controlled text can forge audit lines and terminal escapes in the hub log

- **Location:** `server/services/sampler.ts:80-84`, `server/hosts.ts:185-196`
- **Class:** CWE-117, A09:2021
- **Evidence:**

  ```text
  s.platform = { ... kernel: body.platform.kernel.slice(0, 120) ... }   // control characters kept
  logger.error("[sampler] tick failed:", msg);                          // Drizzle's message includes `params: ...`
  ```
- **What was done:** Text from agents is cleaned before it is logged.
- **Status:** Fixed in `fc667ea`

### [LOW] LOGIC-003 — An alert that opens in a quiet window, or whose delivery fails, is never notified afterwards even if it stays open

- **Location:** `server/services/notifications/dispatcher.ts:84-101`, `server/services/notifications/dispatcher.ts:135-162`, `server/services/alerts.ts:171-181`
- **Class:** CWE-754, A04:2021
- **What was done:** Failed deliveries are tried again for up to 30 minutes. Not changed: an alert that opens in a quiet window is still not announced when the window ends. That is a product decision.
- **Status:** Partly fixed in `3060e7d`

### [LOW] LOGIC-004 — Quiet windows cannot be ended early: no delete route, up to 7 days fleet-wide

- **Location:** `server/routes/alert-policies.ts:19-36`, `shared/schema.ts:308-311`
- **Class:** CWE-841, A04:2021
- **Evidence:**

  ```text
  app.get("/api/quiet-windows", ...) and app.post("/api/quiet-windows", ...) are the only routes; durationMinutes goes up to 7 * 24 * 60.
  Local hub: POST {durationMinutes:10080} -> 201; DELETE and PUT /api/quiet-windows/1 -> 404.
  ```
- **What was done:** `DELETE /api/quiet-windows/{id}` and an "End now" button, with an audit line.
- **Status:** Fixed in `1ad6a08`

### [LOW] LOGIC-006 — Agent-driven rows and per-service state have no per-host cap

- **Location:** `server/services/sampler.ts:256-268`, `server/services/fleet-inventory.ts:55-62`, `server/services/alerts.ts:101-104`, `server/services/sampler.ts:236-270`, `server/services/fleet-inventory.ts:66-74`, `server/services/systemd.ts:311-325`
- **Class:** CWE-770, A04:2021 · **also reported as:** API-006
- **Evidence:**

  ```text
  serviceDownSince.set(key, since);   // removed only on 'ok' or when an open alert's unit disappears
  return !previous || previous.fingerprint !== row.fingerprint || ...;   // any change = new row, kept 30 days
  listRecent(since): no LIMIT
  Measured: 60 flapping units created 581 alert rows in 60 simulated minutes (probes/authz/flood.mts). Read from code, not run to exhaustion: 500 fresh unit names per sample leave 500 map entries per minute; one changed field per minute writes 1,440 inventory rows per day.
  ```
- **What was done:** 100 service alerts per host, one inventory row per ten minutes for a host that keeps changing, and an alert list of at most 1,000.
- **Status:** Fixed in `6428b76`

### [LOW] SECRETS-001 — Host access details in old plan documents

- **Class:** CWE-200, A05:2021
- **What was done:** Removed from the documents. Git history keeps the old text, so the operator decides whether to change what it names.
- **Status:** Partly fixed (git history) in `0347a3c`

### [LOW] WEB-001 — Google sign-in leaves a Firebase refresh token in IndexedDB after PiDeck logout

- **Location:** `client/src/lib/firebase.ts:27-34`, `client/src/lib/firebase.ts:38-47`, `client/src/hooks/use-auth.ts:118-126`
- **Class:** CWE-613, A07:2021
- **Evidence:**

  ```text
  authInstance = getAuth(appInstance);  // no persistence option
  ...
  const idToken = await credential.user.getIdToken();
  return idToken;  // no signOut(); the logout mutation only POSTs /api/auth/logout
  
  Installed SDK, getAuth(): persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence]. client/src has no signOut, setPersistence or inMemoryPersistence call.
  ```
- **What was done:** In-memory persistence, sign-out after the ID token, and removal of what older versions stored. The popup itself was not tried in a real browser with a Google account.
- **Status:** Fixed in `f543786`

### [LOW] WEB-004 — SSRF guard classifies several non-public IPv6 ranges as public

- **Location:** `server/services/notifications/egress.ts:113-130`
- **Class:** CWE-918, A10:2021
- **Evidence:**

  ```text
  const isNat64 = g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && ... ;
  ...
  return "public";
  
  Probe through resolveAndValidateEgress (HTTPS, default options):
  [::ffff:0:127.0.0.1] ALLOWED (IPv4-translated ::ffff:0:0/96)
  [64:ff9b:1::a9fe:a9fe] ALLOWED (local-use NAT64 64:ff9b:1::/48, embeds 169.254.169.254)
  [fec0::1] ALLOWED (deprecated site-local)
  [2001:0:...] ALLOWED (Teredo)
  [100::1], [2001:db8::1] ALLOWED (discard, documentation)
  The same addresses are accepted when they come from DNS.
  ```
- **What was done:** Only 2000::/3 is public, without Teredo and documentation ranges; IPv4 inside `::ffff:0:0:0/96` is checked.
- **Status:** Fixed in `582140a`

### [INFO] AUTHN-004 — Lockout check and failure count are separated by the bcrypt await, so parallel guesses exceed the 5-failure lockout

- **Location:** `server/routes/auth.ts:58-85`, `server/routes/auth.ts:155-175`, `server/services/login-lockout.ts:27-55`
- **Class:** CWE-362, A07:2021
- **Suggested change:** Reserve the attempt before the await: count a failure synchronously when the attempt starts and clear it on success, or keep an in-flight count per key that lockedFor() includes.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] AUTHN-005 — Password change still accepts passwords over 72 bytes, which bcrypt truncates (CRYPTO-004, still open)

- **Location:** `server/services/auth.ts:32-54`, `scripts/install-helper.mjs:58-66`
- **Class:** CWE-916, A02:2021
- **Suggested change:** Reject new passwords with Buffer.byteLength(password, 'utf8') > 72 in validatePasswordStrength() and strengthProblem(). Do not apply the limit at login, so existing long passwords keep working.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] AUTHN-006 — Google sign-in does not require a recent authentication (auth_time) or the Google provider

- **Location:** `server/services/firebase-auth.ts:136-165`, `server/routes/auth.ts:212-235`
- **Class:** CWE-294, A07:2021
- **Suggested change:** Reject tokens whose auth_time is older than about 5 minutes and whose firebase.sign_in_provider is not google.com. First check that the client always runs a fresh popup or redirect sign-in before it posts the token.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] AUTHN-007 — SECURITY.md says state-changing requests require JSON, but no code enforces a content type

- **Location:** `SECURITY.md:32`, `server/hub.ts:52`, `server/routes/auth.ts:281-296`
- **Class:** CWE-1059, A05:2021
- **Suggested change:** Either correct the sentence in SECURITY.md, or answer 415 for state-changing /api requests that have a body with a content type other than application/json.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] AUTHZ-002 — no-store header is skipped for case-variant API paths (/API/...), though the routes still answer

- **Location:** `server/routes.ts:39-44`, `server/routes.ts:40-41`
- **Class:** CWE-178, A05:2021 · **also reported as:** WEB-005
- **Suggested change:** Mount the header with app.use("/api", ...) like the auth and same-origin middleware, instead of a string comparison. Use the same case-insensitive test in server/middleware/errorHandler.ts:14.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] CICD-011 — A patch release of an older line would move the Docker latest tag back to the older version

- **Location:** `.github/workflows/release.yml:211-222`, `compose.yaml:16`, `docs/DOCKERHUB.md:58`
- **Class:** CWE-1357, A08:2021
- **What was done:** `latest` moves only for the highest stable version.
- **Status:** Fixed in `2adf0c2`

### [INFO] CONTAINERS-004 — Mutable references remain next to the digest-pinned base images

- **Location:** `Dockerfile:1`, `compose.yaml:16`, `docs/DOCKERHUB.md:128`
- **Class:** CWE-1357, A08:2021
- **Suggested change:** Pin the frontend by digest or remove the syntax line if no feature needs it. Default PIDECK_TAG to the current release in compose.yaml and bump it with the release. Pin postgres in the Docker Hub sample.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] CRYPTO-002 — Notification secrets are stored in plain text in PostgreSQL, and the docs do not say so

- **Location:** `shared/schema.ts:215`, `migrations/0005_alert_notifications.sql:6`, `server/services/notifications/store.ts:112-130`, `docs/INSTALL.md:802-828`
- **Class:** CWE-312, A02:2021
- **Suggested change:** Document it in SECURITY.md and INSTALL.md, including that dumps hold these secrets. Optionally encrypt the column with AES-256-GCM under a separate key from .env, so a dump alone is not enough.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] CRYPTO-003 — Remote database connections without sslmode are unencrypted, with no warning and no documentation

- **Location:** `server/pg-pool.ts:12-17`, `scripts/install/db.sh:19-25`, `docs/INSTALL.md:112`
- **Class:** CWE-319, A02:2021
- **Suggested change:** At startup, warn once when the DATABASE_URL host is not loopback or a socket and no sslmode is set, like warnCleartextHosts() does for agents (the compose service name needs an exception). Document sslmode=verify-full for --database-url.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] CRYPTO-004 — The webhook signature format is not documented, including the timestamp check that receivers need against replay

- **Location:** `server/services/notifications/adapters.ts:38-62`, `docs/INSTALL.md:812`
- **Class:** CWE-294, A08:2021
- **Suggested change:** Document it: HMAC-SHA256 over the raw body, compare in constant time, reject a `timestamp` older than about five minutes, and de-duplicate on alertId + event. No code change is needed.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] GAP-002 — Remote-log audit and cross-origin refusal lines record the proxy address instead of the client address behind a CDN

- **Location:** `server/routes/hosts.ts:14-22`, `server/middleware/sameOrigin.ts:63`
- **Class:** CWE-778, A09:2021
- **Suggested change:** Use clientKey(req) in both places, as auth.ts, hostLogs.ts and system-update.ts do.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] GAP-003 — All Docker container labels are sent to the browser and from agents to the hub, although nothing uses them

- **Location:** `server/routes/docker.ts:44-58`, `shared/schema.ts:52`, `shared/api-schemas.ts:325`
- **Class:** CWE-200, A01:2021
- **Suggested change:** Drop labels from the response and the schema, or keep an allowlist such as com.docker.compose.project.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] INFRA-008 — Dry-run logs are appended to a predictable file name in /tmp

- **Location:** `scripts/install.sh:231-240`, `scripts/uninstall.sh:64-67`
- **Class:** CWE-377, A01:2021
- **Suggested change:** Create the dry-run log with mktemp, e.g. mktemp "${TMPDIR:-/tmp}/pideck-install-dryrun-$TS.XXXXXX".
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] INFRA-009 — nginx examples send a second, broader HSTS header and forward Upgrade although PiDeck has no WebSocket

- **Location:** `deploy/nginx/pideck.conf.example:38-41`, `deploy/nginx/pideck.conf.example:50-51`, `docs/nginx/pideck.example.conf:29-32`, `server/security.ts:108-127`
- **Class:** CWE-16, A05:2021
- **Suggested change:** Remove the four add_header lines that the app already sends, or hide the upstream copies with proxy_hide_header, and make includeSubDomains a commented opt-in. Remove the map block and the Upgrade/Connection lines and set `proxy_set_header Connection "";`.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] INJECTION-007 — Log readers check a path and then open it by name without O_NOFOLLOW, so the symlink check can be raced

- **Location:** `server/routes/hostLogs.ts:62-90, 274, 294`, `server/services/agent-logs/sources.ts:126-146, 251-253, 308-313`
- **Class:** CWE-367, A01:2021
- **Suggested change:** Open with fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK, then fstat the handle, require isFile(), and compare dev/ino with the validated stat. Use realpath on the agent as the hub does.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] LOGIC-008 — The default-password gate fails open if the admin lookup errors at startup

- **Location:** `server/storage.ts:57-60`, `server/storage.ts:90-93`, `server/routes/auth.ts:326-333`
- **Class:** CWE-636, A04:2021
- **Suggested change:** Make the state tri-valued (unknown/default/changed) and treat unknown as default in requireAuth, or run the comparison again at each password login.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] SECRETS-003 — .dockerignore does not exclude credential files that .gitignore covers

- **Location:** `.dockerignore:1-17`, `Dockerfile:25`
- **Class:** CWE-538, A05:2021
- **Suggested change:** Add the credential, key, dump and cookie patterns from .gitignore to .dockerignore.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] SECRETS-004 — A password literal removed earlier is still in git history

- **Class:** CWE-798, A07:2021
- **What was done:** **ROTATE REQUIRED** if the value is still in use anywhere. It cannot be removed without rewriting history.
- **Status:** Manual action

### [INFO] WEB-003 — ntfy alerts are never delivered for a host whose label has characters outside Latin-1, while the channel test passes

- **Location:** `server/services/notifications/adapters.ts:69`, `server/services/notifications/adapters.ts:81`, `server/services/notifications/egress.ts:335-336`
- **Class:** CWE-172, A09:2021
- **What was done:** The title is sent as an RFC 2047 word when it is not plain ASCII.
- **Status:** Fixed in `c91087e`

### [INFO] WEB-006 — 416 responses for /assets are marked public, immutable for one year

- **Location:** `server/static.ts:115-121`
- **Class:** CWE-524, A05:2021
- **Suggested change:** In the 416 branch, set Cache-Control: no-store and remove Content-Type and Content-Encoding before ending the response.
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] WEB-007 — Error handler reflects request text as text/html, without CSP for body-parse errors

- **Location:** `server/middleware/errorHandler.ts:17`, `server/hub.ts:52`, `server/hub.ts:105`
- **Class:** CWE-79, A03:2021
- **Suggested change:** Send non-API errors with res.type("text/plain"), and install the CSP before express.json().
- **Status:** Reported, not fixed (below the fix threshold)

### [INFO] WEB-008 — CSP allows scripts from www.gstatic.com, which the Firebase Auth SDK in use does not load

- **Location:** `server/security.ts:24-36`
- **Class:** CWE-693, A05:2021
- **Suggested change:** Remove https://www.gstatic.com from script-src, then test Google popup sign-in with the CSP enforcing.
- **Status:** Reported, not fixed (below the fix threshold)


## 5. Route / endpoint access matrix


Commit 610b325. Every route in the source is listed. Most hub rows were also requested with and without a session on a local build; the metrics aliases, some Docker/pm2 actions and the write success paths were read from code. Agent rows come from the allowlist, with 17 requests as a sample check.
`requireAuth` also answers 403 in production while the admin password is still the default, except on me, logout and change-password.
There is one admin role, so there are no per-user or per-object checks.

### Hub (registration order)

| Method | Path | Auth required | Authorization check | Notes |
|---|---|---|---|---|
| * | (all paths) | - | helmet headers, express.json (100 kB) | JSON is parsed before auth on every path |
| POST | /csp-report | public | none | Production only; 8 kB for CSP types; 20/min per IP, 100/min total |
| GET, HEAD | /assets/* | public | none | `..` and NUL refused, encoded traversal 404; missing file 404 |
| GET, HEAD | /, static files | public | none | express.static on dist/public; dotfiles not served |
| GET | /healthz | public | none | 204 |
| GET | /api/health | public | none | Booleans only; DB ping cached 5 s |
| POST | /api/auth/login | public | same-origin, rateLimitLogin, lockout | Other methods 405 |
| POST | /api/auth/firebase-login | public | same-origin, rateLimitLogin, email allowlist | Other methods 405 |
| POST | /api/auth/logout | public | same-origin | Destroys the caller's own session |
| GET | /api/auth/me | public | none | Signed out: authenticated=false, transport, public Firebase config. HEAD/OPTIONS/other 405 |
| * | /api/* (barrier) | authenticated | app.use('/api', requireAuth) | Everything below; unknown path: 401 signed out, 404 signed in |
| POST | /api/auth/change-password | session | requireAuth + same-origin, rateLimitLogin, lockout, current password | Ends other sessions and streams |
| GET | /api/system/info | session | requireAuth |  |
| GET | /api/metrics/filesystems | session | requireAuth |  |
| GET | /api/metrics/mounts | session | requireAuth |  |
| GET | /api/metrics/ram | session | requireAuth |  |
| GET | /api/metrics/swap | session | requireAuth |  |
| GET | /api/metrics/top-processes | session | requireAuth | n capped at 20 |
| GET | /api/metrics/cpu-freq | session | requireAuth |  |
| GET | /api/metrics/ip-config | session | requireAuth | includeDocker=1 |
| GET | /api/metrics/listening-ports | session | requireAuth | full=1 |
| GET | /api/metrics/firewall-status | session | requireAuth | fixed sudo command |
| GET | /api/metrics/thermal-zones | session | requireAuth |  |
| GET | /api/metrics/power-status | session | requireAuth | cached 5 s |
| GET | /api/metrics/nvme | session | requireAuth | fixed sudo command, cached 5 s |
| GET | /api/docker/containers | session | requireAuth |  |
| GET | /api/pm2/processes | session | requireAuth |  |
| GET | /api/services | session | requireAuth | cached 10 s |
| GET | /api/reboot-check | session | requireAuth |  |
| GET | /api/hostlogs | session | requireAuth | Configured and scanned files only |
| GET | /api/hostlogs/:id | session | requireAuth, LOG_ID_RE, id from the list | No symlinks; redacted before the filter |
| GET | /api/alert-policies | session | requireAuth |  |
| PUT | /api/alert-policies | session | requireAuth + same-origin, zod | Unknown keys stripped, no mass assignment; no audit line (LOGIC-005) |
| GET | /api/quiet-windows | session | requireAuth |  |
| POST | /api/quiet-windows | session | requireAuth + same-origin, strict zod, known host |
| DELETE | /api/quiet-windows/:id | session | requireAuth + same-origin | New in this branch (LOGIC-004) |
| GET | /api/notifications/channels | session | requireAuth | Secret shown as hasSecret |
| POST | /api/notifications/channels | session | requireAuth + same-origin, strict zod, URL check | Max 20 channels |
| PUT | /api/notifications/channels/:id | session | requireAuth + same-origin, strict zod, URL check | Secret kept when the URL changes (AUTHZ-001) |
| DELETE | /api/notifications/channels/:id | session | requireAuth + same-origin, integer id |  |
| POST | /api/notifications/channels/:id/test | session | requireAuth + same-origin, integer id | 10/min per channel |
| GET | /api/notifications/deliveries | session | requireAuth | Limit 50 |
| GET | /api/inventory | session | requireAuth |  |
| POST | /api/diagnostics/bundle | session | requireAuth + same-origin, strict zod, known host | Line and byte caps |
| GET | /api/history | session | requireAuth | known host, fixed ranges |
| GET | /api/system/history | session | requireAuth | local alias |
| GET | /api/alerts | session | requireAuth | known host; no row limit (LOGIC-006) |
| GET | /api/system/alerts | session | requireAuth | local alias |
| GET | /api/overview | session | requireAuth |  |
| GET | /api/hosts | session | requireAuth | No tokens or URLs in the answer |
| GET | /api/hosts/:id/* | session | requireAuth, registry host, exact raw-path allowlist | Encoded, `//`, `..`, upper case and query strings: 400; logs accept lines/filter only |
| non-GET | /api/hosts/* | session | requireAuth + same-origin | 405 read-only (HEAD is served as GET) |
| GET | /api/stream | session | requireAuth, known host, topic allowlist | 4 per session, 100 total; session re-checked every 25 s |
| POST | /api/system/update | session | requireAuth + same-origin | One run at a time (synchronous check and start) |
| GET | /api/system/update | session | requireAuth |  |
| POST | /api/docker/containers/:id/restart | session | requireAuth + same-origin, id pattern | execFile; audit line |
| POST | /api/docker/containers/:id/stop | session | requireAuth + same-origin, id pattern | execFile; audit line |
| POST | /api/docker/containers/:id/start | session | requireAuth + same-origin, id pattern | execFile; audit line |
| POST | /api/pm2/processes/:name/restart | session | requireAuth + same-origin, name pattern and listed | `all` refused; cannot stop itself |
| POST | /api/pm2/processes/:name/stop | session | requireAuth + same-origin, name pattern and listed | `all` refused; cannot stop itself |
| GET | /api/cron/jobs | session | requireAuth |  |
| POST | /api/cron/run | session | requireAuth + same-origin, command must be in the crontab | Max 4 runs, one per command |
| GET | /* (SPA fallback, /demo) | public | none | index.html; //api/... and /%61pi/... land here, not on the API |

### Agent (PIDECK_MODE=agent; fixture mode uses the same checks)

| Method | Path | Auth required | Authorization check | Notes |
|---|---|---|---|---|
| * | (all paths, unknown included) | bearer | agentAuth, then agentAllows | No token: 401; 429 after 10 failures per address |
| GET | /api/agent/info | bearer | exact allowlist |  |
| GET | /api/agent/sample | bearer | exact allowlist |  |
| GET | /api/agent/logs | bearer | exact allowlist | 404 unless PIDECK_AGENT_LOGS=on |
| GET | /api/system/info | bearer | exact allowlist |  |
| GET | /api/metrics/ram | bearer | exact allowlist |  |
| GET | /api/metrics/swap | bearer | exact allowlist |  |
| GET | /api/metrics/cpu-freq | bearer | exact allowlist |  |
| GET | /api/metrics/top-processes | bearer | exact allowlist |  |
| GET | /api/metrics/filesystems | bearer | exact allowlist |  |
| GET | /api/metrics/mounts | bearer | exact allowlist |  |
| GET | /api/metrics/nvme | bearer | exact allowlist |  |
| GET | /api/metrics/power-status | bearer | exact allowlist |  |
| GET | /api/metrics/thermal-zones | bearer | exact allowlist |  |
| GET | /api/metrics/firewall-status | bearer | exact allowlist |  |
| GET | /api/metrics/ip-config | bearer | exact allowlist |  |
| GET | /api/metrics/listening-ports | bearer | exact allowlist |  |
| GET | /api/reboot-check | bearer | exact allowlist |  |
| GET | /api/docker/containers | bearer | exact allowlist |  |
| GET | /api/pm2/processes | bearer | exact allowlist |  |
| GET | /api/services | bearer | exact allowlist |  |
| GET | /api/agent/logs/:id | bearer | id pattern, configured sources only | 404 unless PIDECK_AGENT_LOGS=on |
| HEAD, OPTIONS, POST, ... | any | bearer | agentAllows is GET only | 404; case variants, trailing or double slash and %-encoding also 404 |

### Path matching results (hub)

| Request | Signed out | Signed in |
|---|---|---|
| /API/system/info | 401 | 200, no `no-store` (AUTHZ-002) |
| /api/system/info/ | 401 | 200 |
| /api//system/info, /api/./system/info, /api/system%2Finfo | 401 | 404 |
| //api/system/info, /%61pi/system/info | 200 index.html | 200 index.html |
| HEAD, OPTIONS /api/system/info | 401 | 200 |
| POST /API/cron/run with a foreign Origin | 403 | 403 |


## 6. Dependency summary

- `npm audit --omit=dev`: 0 vulnerabilities before and after.
- Development only: `minimatch` 10.2.6 through the mutation-testing tool, two moderate advisories that this project cannot reach (DEPS-005). It needs a major update of that tool.
- No dependency was changed in this branch.

## 7. Positive observations

- All routes except health, sign-in and static files need a session, and every write needs the same origin.
- Agents answer GET only, from an allowlist, and store only the hash of their token.
- Webhook targets are resolved once and the connection is pinned to the checked address.
- React escapes all agent and log text, and the CSP allows no inline scripts.
- Actions are pinned by SHA, containers run without root on a read-only file system, and releases are attested.

## 8. Recommendations beyond this branch

- Follow signed release tags in `install.sh --update` (CICD-005): done in 4.2.1.
- A database role without superuser rights in the Compose stacks (CONTAINERS-003).
- A root-owned wrapper for the system update (INFRA-003).
- Tell the user about alerts that are still open when a quiet window ends (LOGIC-003).
- Encrypt notification secrets in the database (CRYPTO-002).

## 9. Out-of-scope observations

- `tests/e2e/host-header.spec.ts` sometimes fails in CI because a request is still running at the end of the test. Not a security matter.


## Appendix A — Rejected findings

- **DEPS-004** Browser-only packages are production dependencies and ship in the server image: Not a security issue: the finding names no attacker and no exploit path. It is image size and tidiness, and the proposed move would drop shipped browser code from the production audit.
- **DEPS-005** minimatch 10.2.6 advisories (dev only, through Stryker) are not reachable: Not a vulnerability here: the finding itself shows that the advisories are unreachable, in a dev-only tool with a fixed config. Normal Dependabot updates cover it.

## Appendix B — Tool output summary

| Tool | Result before | Result after |
|---|---|---|
| Unit tests | 1,063 passed, 27 skipped (no database) | 1,192 passed, 0 skipped (with PostgreSQL 18) |
| Browser tests | 273 passed | 273 passed |
| Installer tests | not counted separately | 217 checks passed |
| TypeScript, ESLint, ShellCheck, knip | clean | clean |
| gitleaks, whole history | 13 hits, all test values | 0 open hits (reviewed ones listed in `.gitleaksignore`) |
| osv-scanner, npm audit | 2 moderate, development only | unchanged |
| zizmor | input for the auditors | 4 low, no medium or high |
| Trivy, image, amd64 and arm64 | not run in this phase | no fixable critical or high |
| semgrep, hadolint, actionlint, Trivy config | input for the auditors; confirmed hits are findings above | not rerun, except actionlint: style hints only |
