# Security Audit — PiDeck — 2026-11-29

## 1. Executive summary

The full 14-layer review of PiDeck v3.0.0 at `e190bd292190095b31415243d20290027fb397ab` identified no new, reproducible security findings. Review emphasized the v3.0.0 changes to diagnostics export, alert policies, fleet inventory, agent protocol handling, the public demo, migrations, and CI/release workflows. A separate verifier re-read the relevant routes and data flows and found no missed concrete issue. All findings marked fixed in the 2026-11-26 audit were checked for regression; none regressed.

**Manual actions required:** Verify whether any installation still uses the previously exposed bootstrap password from public Git history and rotate it if so. GitHub repository settings from the prior audit (required branch checks, Dependabot security updates, and private vulnerability reporting) were not re-probed; confirm them in repository settings.

| Severity | Found | Confirmed | Fixed | Deferred | Rejected |
|---|---:|---:|---:|---:|---:|
| Critical | 0 | 0 | 0 | 0 | 0 |
| High | 0 | 0 | 0 | 0 | 0 |
| Medium | 0 | 0 | 0 | 0 | 0 |
| Low | 0 | 0 | 0 | 0 | 0 |
| Info | 0 | 0 | 0 | 0 | 0 |

Top audit observations:

1. Agent responses are bounded and parsed as untrusted JSON; remote calls use configured destinations, a path allowlist, redirect rejection, timeouts, and response-size limits.
2. The diagnostics export validates its request, authenticates the caller, redacts and truncates remote log lines, and enforces a serialized bundle size cap.
3. The public `/demo` page uses local synthetic fixtures and does not access authenticated APIs or real fleet data.

## 2. Scope & method

- **Target:** public `hexawulf/PiDeck`, `main`, v3.0.0 commit `e190bd292190095b31415243d20290027fb397ab`.
- **Work location:** fresh audit clone; the live checkout was not accessed or changed.
- **Primary delta:** `26a9d38..e190bd2`.
- **Included:** all 14 skill layers; route authorization matrix; regression review of all prior findings marked fixed; independent Phase 2 verification.
- **Out of scope:** `node_modules/`, `dist/`, `migrations/meta/`, and `docs/screenshots/`.
- **Restrictions observed:** no production requests, SSH, real database migrations, or change-password POSTs. E2E used only the project’s local harness and did not reach a test spec.
- **Audit style:** parallel read-only layer review followed by a fresh independent verifier. Regression review was also performed separately.

Layers covered: secrets, dependencies, authentication, authorization, injection/input handling, web/client, API, cryptography, containers/runtime, infrastructure, CI/CD, logging/privacy, business logic, and LLM/agent features. The LLM layer was reviewed and marked not applicable: the repository has no LLM integration or prompt/tool surface.

Tools and versions: Node.js `v24.22.3`, npm `11.14.1`, ShellCheck `0.11.0`. `npm ci --ignore-scripts` installed the lockfile without running dependency lifecycle scripts. `npm audit --omit=dev --audit-level=high` reported zero vulnerabilities. `gitleaks`, `trufflehog`, `semgrep`, `osv-scanner`, `trivy`, `hadolint`, `checkov`, `tfsec`, `actionlint`, and `zizmor` were unavailable; manual review and npm’s advisory database were used instead. The historical secret review was limited and cannot confirm rotation or whether an installation still uses that credential.

### Baseline checks

- `npm run check`: pass.
- `npm run lint`: pass.
- `npm test`: 74 test files passed, 2 skipped; 789 tests passed, 22 skipped.
- `npm run check:shell`: pass.
- `npm run build`: pass; Vite emitted a large-chunk advisory warning.
- `npm run test:e2e`: harness built the app and started local test agents, but the hub exited before Playwright’s health check because `SESSION_SECRET` was not set. No specs ran. This baseline limitation should be resolved before relying on local E2E results.

Static review cannot prove runtime behavior across every supported host configuration, validate external GitHub settings, or determine whether previously exposed credentials remain in use.

## 3. Architecture & trust boundaries

PiDeck is a React/Vite browser application and an Express/TypeScript server that can run as a hub or a read-only agent. The hub stores users, sessions, metrics, alerts, policy settings, and inventory snapshots in PostgreSQL. It reads local host data and constrained process integrations, then proxies configured read-only requests to agents. The agent has no database dependency and uses bearer-token authentication plus a GET allowlist.

```mermaid
flowchart LR
  Browser[Browser] -->|HTTP session| Hub[Express hub]
  Browser -->|public route| Demo[Static synthetic demo]
  Hub -->|authentication and same-origin checks| API[Hub API]
  API --> DB[(PostgreSQL)]
  API --> OS[Host files and constrained system integrations]
  API -->|configured URL, bearer token, GET allowlist| Agent[Read-only agent]
  Agent -->|bounded JSON| API
```

Trust boundaries reviewed include browser-to-hub requests, unauthenticated public routes, the hub-to-agent boundary, agent-provided platform/services/log data, database persistence, filesystem/log reads, and constrained process execution.

## 4. Findings

No new findings were confirmed. No fixes were required.

### Prior audit regression check

All findings marked fixed in `SECURITY_AUDIT_2026-11-26.md` were checked against this target. No regression was found. The earlier report’s manual actions remain operator tasks: historical credential rotation/usage verification and external GitHub setting checks. `CONTAINERS-002` remains an accepted deployment risk because PiDeck runs with Docker group access; no socket proxy was added. Systemd hardening directives remain as documented for `--sudoers` and hub update compatibility.

## 5. Route / endpoint access matrix

| Method | Path | Auth required | Authorization check | Notes |
|---|---|---|---|---|
| GET | `/api/health` | No | Health/schema status only | Public health endpoint |
| POST | `/api/auth/login`, `/api/auth/firebase-login` | No | Login throttling | Public authentication entry points |
| GET | `/api/auth/me` | No | Current session status only | Does not expose deployment details |
| POST | `/api/auth/logout` | No | Destroys caller’s session | No other account access |
| GET | `/api/system/*`, `/api/metrics/*`, `/api/network/*`, `/api/docker/*`, `/api/pm2/*` | Yes | Hub-wide `requireAuth` | Read endpoints behind authentication |
| GET | `/api/hostlogs/*` | Yes | Hub-wide `requireAuth` | Configured sources only |
| GET | `/api/metrics/{thermal-zones,power-status,nvme}` | Yes | Explicit `requireAuth` | Defense in depth |
| GET, PUT | `/api/alert-policies` | Yes | `requireAuth`; shared schema validation on writes | Authenticated policy management |
| GET, POST | `/api/quiet-windows` | Yes | `requireAuth`; schema and configured-host checks | Authenticated quiet-window management |
| GET | `/api/inventory` | Yes | `requireAuth` | Reads retained host snapshots |
| POST | `/api/diagnostics/bundle` | Yes | `requireAuth` and same-origin API middleware | Bounded JSON export |
| GET | `/api/history`, `/api/system/history`, `/api/alerts`, `/api/system/alerts`, `/api/overview` | Yes | `requireAuth` | Fleet data |
| GET | `/api/hosts` | Yes | `requireAuth` | Configured host summaries |
| GET | `/api/hosts/:id/*` | Yes | `requireAuth`; exact agent path allowlist | Hub proxy to configured agents |
| GET, POST | `/api/system/update` | Yes | `requireAuth`; same-origin on mutation | Starts update job asynchronously |
| GET | `/api/reboot-check`, `/api/services`, `/api/cron/jobs` | Yes | `requireAuth` | Read-only status |
| POST | Docker restart/stop/start routes | Yes | `requireAuth`; same-origin; constrained IDs | Privileged host actions |
| POST | PM2 process restart/stop routes | Yes | `requireAuth`; same-origin; validated process names | Rejects unsafe targets |
| POST | `/api/cron/run` | Yes | `requireAuth`; same-origin; current crontab matching | Bounded concurrent execution |
| POST | `/api/auth/change-password` | Yes | `requireAuth`, same-origin, throttling | Not called during E2E |
| GET | Agent API paths | Bearer token | Token auth precedes exact GET allowlist | Read-only and database-free |
| GET | `/demo` | No | None | Static synthetic fixture; no API access |

## 6. Dependency summary

`npm audit --omit=dev --audit-level=high` found no vulnerable production dependencies. The lockfile is present and `npm ci --ignore-scripts` completed. No dependency changes were made.

## 7. Positive observations

- API authentication and same-origin middleware are mounted centrally, with explicit checks repeated on privileged handlers.
- The agent is read-only, database-free, token-authenticated, and restricts methods and paths.
- Hub proxy requests reject redirects, constrain response size, validate JSON responses, and use configured agent destinations.
- Agent-reported strings are bounded before inventory storage; service inventory caps the number and length of unit names.
- Diagnostic exports limit input, scrub logs, and enforce a total byte cap.
- `.gitignore`, `SECURITY.md`, Dependabot configuration, workflow read permissions, pinned GitHub Actions, and CI secret scanning are already present.

## 8. Recommendations beyond this PR

- Fix the local E2E harness startup configuration so it provides a test-only `SESSION_SECRET`, then rerun E2E against the local harness and its scratch database.
- Consider querying only the latest inventory snapshots in PostgreSQL instead of loading all retained snapshots on every sampler tick; persistent agent-reported field churn can increase bounded read work during the 30-day retention window.
- Recheck repository-level branch protection, Dependabot security-update settings, and private vulnerability reporting in GitHub.
- Verify historical credential rotation as a separate operator action.

## 9. Out-of-scope observations

No concrete issue was confirmed in excluded paths. Build outputs and dependencies were excluded from source review. GitHub repository settings and historical credential validity were not independently checked.

## Appendix A — Rejected findings

None. The layer audit and regression review produced no candidate findings requiring rejection.

## Appendix B — Raw tool output summary

- Dependency installation: 715 packages installed; npm reported zero vulnerabilities.
- Production dependency audit: zero vulnerabilities.
- Baseline typecheck, lint, unit tests, shell check, and build passed.
- Baseline Playwright run stopped before specs because `SESSION_SECRET` was absent in the local production-mode test harness.
- Dedicated secret, SAST, IaC/container, and workflow scanners were unavailable; see Section 2.
