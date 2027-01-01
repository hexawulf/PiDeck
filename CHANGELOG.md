# Changelog

All notable changes to PiDeck will be documented in this file.

## [Unreleased]

## [4.2.1] - 2027-01-01

Updates install signed releases only.

### Security
- `install.sh --update` goes to the newest release, and only when its tag is signed with the release key that came with the installed version. Before, it took the newest commit of the branch and ran it, partly with sudo, so anyone able to push to the repository could have run code as root on every host that updates. **From 4.2.0 or older, do the first update as described in [the install guide](docs/INSTALL.md#update-rollback-uninstall):** the old updater checks nothing. (CICD-005 of the 2026-12-23 audit, now rated High.)

### Added
- `install.sh --checkout-release` makes the same check and checks the release out, without build or restart. It replaces `git pull` on agents that run a prebuilt bundle.

### Changed
- `--update` needs `gpg`. It no longer installs unreleased commits of `main`, and it works on a checkout of a release tag too.

## [4.2.0] - 2026-12-25

Workstations: hosts for which being switched off is normal.

### Added
- Workstations: list hosts that are switched off now and then in `PIDECK_WORKSTATIONS`. Offline is normal for them: no "offline" alert, not counted as a problem, and the Fleet page and the host's own pages show "Offline since …" with the time that has passed.

### Fixed
- Installer: `--agent` works on systems whose `hostname` has no `-I` option, such as Arch Linux. It said that the bind address was not an address of the host.
- Search engines: the canonical link of every page names `pideck.dev`, also on a self-hosted install. Since 3.1.0 a public install named its own address, and so competed with the official site in search results.

## [4.1.0] - 2026-12-24

Search and download whole logs, look back at a year of alerts, and see who did what.

### Added
- Logs on the hub: **Search all** looks through the whole file, not only the lines shown, and gives line numbers (up to 1,000 matches). The button next to it downloads the whole file. Both replace secrets first, so part of a password finds nothing.
- Logs on the hub: packed logs (`.gz`) in `~/logs` and nginx's own rotated logs are listed and can be read, searched and downloaded.
- Logs on the hub: its own journald units and Docker containers, in the same list. Off by default; the settings are the ones agents already have (`PIDECK_AGENT_LOGS`, `PIDECK_AGENT_JOURNAL_UNITS`, `PIDECK_AGENT_DOCKER_LOGS`).
- Alerts: a **History** tab with every alert of the last 365 days (`PIDECK_ALERT_DAYS`): start, end, duration, and whether its message was sent. Filter by host, type, severity and time; export as CSV.
- **Audit log**, a new page (Settings, or the command palette): sign-ins, failed ones too, restarts, cron runs, log reads, updates and changed settings, with who, when and from which address. Filters, and export as CSV and NDJSON. Kept for 365 days (`PIDECK_AUDIT_DAYS`). It holds no secrets, no command arguments and no log text.

### Changed
- Alerts: an alert that opens in a quiet window and is still open when the window ends is now sent then, once. One that is over by then sends nothing.
- Alert pop-ups: never more than one, and several alerts are one summary, critical ones first. It moves to where it covers no button, and on phones stays above the navigation.
- Fleet: "Quiet alerts for 1 hour", the diagnostic bundle and its log lines option are now in a menu (⋮) on each card.
- Cron: every schedule is shown in words ("Every 15 minutes from 09:00 to 17:45, Monday to Friday"), also steps, lists, ranges, weekdays and `@daily` forms. One that PiDeck can't read is shown as it is.
- Resolved alerts are kept for `PIDECK_ALERT_DAYS`, no longer for `PIDECK_HISTORY_HOURS`.
- Logs on the hub: **Follow** fetches only the lines written since the last time, not the whole end of the log every 3 seconds. It says when a log was rotated or emptied, and goes on after a short interruption.
- The dashboard loads less: 140 KB instead of 159 KB (compressed), because the hints of the header buttons are loaded when the first one is shown.

### Fixed
- Logs on phones: a long list of logs lay under the log viewer and could not be scrolled, and the last button of the viewer was cut off.

### Security
- Logs, on the hub and on agents: a private key whose lines end with a carriage return only, one that begins on the line where another ends, and one without a line break before its END were shown in part.
- Logs, on the hub and on agents: a secret on the 8 kB limit of a very long line could be shown in part, because the line was cut before it was redacted. It is now redacted first.

### Upgrade
- One migration (a table for the audit log, a column and an index for alerts). It takes well under a second. 4.0.5 agents work with this hub; update them too for the log fixes.
- If you go back to 4.0.5, no restore is needed, but 4.0.5 deletes resolved alerts older than `PIDECK_HISTORY_HOURS` (24 h). Export the alert history first.

## [4.0.5] - 2026-12-23

Fixes from a security audit of 4.0.4 ([report](docs/security/SECURITY_AUDIT_2026-12-23.md)). No critical or high finding. No migration. Update the agents too: they redact their own logs. If you used **Update System** or `--sudoers`, run the installer with `--sudoers` again so the rule is checked.

### Security
- Sign-in: attempts are counted per IPv6 network (/64) instead of per address, `CF-Connecting-IP` counts only when it comes from Cloudflare or a local tunnel, and at most three password checks run at once.
- Sessions: a password change also ends a sign-in that was still running with the old password, and a new `APP_PASSWORD` ends the sessions opened with the old one. Google sign-in stores nothing in the browser any more.
- Agents: bad data from one host no longer stops history and alerts of the other hosts, and what one agent can store is capped.
- Notifications: every host has its own message limit, so a noisy host cannot hide another one's alert. Messages that could not be sent are tried again for up to 30 minutes while the alert is open. Changing a channel's server or type needs its secret entered again.
- Logs: filters stop after 250 ms, and redaction covers more formats: Digest and list headers, escaped JSON, special characters in URL passwords, AWS keys, `_PASS`/`Pwd`, JWT, provider tokens, webhook addresses and PGP keys.
- Audit lines for changes to notification channels, alert policies and quiet windows, and for diagnostic exports.
- Docker: `compose.yaml` leaves `TRUST_PROXY` to PiDeck, so plain-HTTP LAN mode trusts no forwarded address. If you copied the older example, remove its `TRUST_PROXY` line there.
- Installer: no install scripts of packages run, `.env` and its backups are always 0600, `--sudoers` accepts only root's own tools, database backups keep the TLS settings, and `uninstall --purge` deletes the `.env` copies.

### Added
- Alerts: **End now** ends a quiet window (`DELETE /api/quiet-windows/{id}`).

### Fixed
- ntfy alerts for hosts whose label has characters such as 書 or – were never delivered.
- `install.sh` prints a restore command that does not show the database password.

## [4.0.4] - 2026-12-23

Safer and more honest logs. No migration, no API change. Update the agents too: they redact their own logs.

### Security
- Logs: the body of a private key is now redacted on the hub and on agents. Before, only its `BEGIN` line was, and the lines after it were shown. This also works when the lines you asked for start or stop inside a key.
- Logs on the hub: terminal colour codes between a name and its value (`token`, colour reset, `=value`) no longer keep the value from being redacted. The codes are removed, as agents already did.

### Fixed
- Logs: the viewer now says when a file has older lines than the ones shown. Before, reading the last 1,000 of 20,000 lines looked complete, and a filter without matches said "No log entries found" although it had searched only those lines.
- Logs on the hub: files whose names differ only in punctuation (`app-1.log`, `app_1.log`) can each be opened, and so can files with very long names. Other logs keep their pins and links.
- Alerts: an open alert in a quiet window is listed and marked "Quieted". Before, the page could say "No open alerts. Everything is quiet." The badge, the count and the pop-ups still leave it out.

## [4.0.3] - 2026-12-20

A tidy dashboard on every host. No migration, no API change; agents need no update.

### Fixed
- Dashboard: no more holes between cards. Every row fills the width, its cards share top and bottom edges, and the gaps are the same everywhere. Cards a host can't provide (Power, NVMe and thermal sensors on a NAS or VPS) were taken out after the layout was computed, and the grid closed gaps only upwards, never sideways.

### Changed
- Dashboard: Mounts and Filesystem Usage always take the whole row, also in saved layouts, with more room for long paths. Long lists scroll inside the card.
- Dashboard: saved layouts keep their order, but widths adapt to fill each row, and two cards stacked beside a taller one now get a row of their own or join the next. Resizing a card in Edit layout gives the difference to the rest of its row. While you drag or resize, the grid shows the result.

## [4.0.2] - 2026-12-18

### Fixed
- A client that closed its connection just before the hub had opened a script or style file could end the hub process (`ERR_STREAM_UNABLE_TO_PIPE`). No sign-in was needed. The service manager restarted the hub, but open sessions lost their live view. Affects hubs from 3.4.0 to 4.0.1; agents serve no files and are not affected.

## [4.0.1] - 2026-12-18

A clearer navigation. No migration, no API change; agents need no update.

### Changed
- One page navigation in the header, complete on every page: Dashboard, Apps, Logs, Cron, then Fleet, Alerts and Settings. The sidebar holds only the hosts: it picks the host, the header picks the page. In 4.0.0 both were in one column, with two highlighted items and two links to the same page.
- Fleet, Alerts and Settings keep the host you looked at last: Dashboard, Apps and Logs (links, shortcuts and palette) open for that host, not for the hub. The sidebar marks it. Each browser tab remembers its own host.
- The host header (name, state, OS, uptime, sample age, problems) shows on every page of a host, not only on its dashboard. Edit layout is in the same line, so the cards start no lower than before. Uptime is shown once.
- "All hosts" and "Fleet" were two names for one page: it is called Fleet everywhere.
- Hosts that need attention or are offline are tinted in the host list, in addition to their state icon. The list keeps its order.
- Logs is greyed out, with the reason, for a host whose agent does not serve logs, instead of disappearing.
- Phones: the host's pages are at the top of every page; the bottom bar has Fleet, Alerts, Settings and Hosts. The top bar names the selected host and opens the host list.

### Added
- Alerts shows the number of open alerts in the navigation.

## [4.0.0] - 2026-12-17

The "Refresh" release: a new interface on the same hub. No migration, no API change; agents from 3.x keep working and need no update.

### Upgrade note
- Browser preferences move to version 3. If you go back to 3.x, the browser resets the dashboard layout to the default and keeps a backup copy. Export your preferences first if you may roll back.

### Added
- 4.0 shell: one sidebar (icon chips; narrow rail with a small label at 768–1023 px, full from 1024 px) holds the host tabs, the hub pages (Fleet, Alerts, Cron, Settings) and the host list; below 768 px a bottom bar (Fleet / Alerts / Logs / More) with a sheet for the host tabs and hosts takes over. The rail/full choice is a preference applied before first paint, so it never flashes. One shell stays mounted across all pages; every address and every keyboard shortcut works as before. New page `/alerts` (open/recent alerts, quiet windows, alert policy editor) — the only new address.
- 4.0 host header: a slim strip above the dashboard grid shows the host's name, its state badge (the same shared `tileState()` as the fleet cards), OS, uptime and sample age; a "Problems on this host" strip appears only when the host has open alerts, failed/down services or is offline, and links to `/alerts`. The dashboard grid itself is unchanged (same widgets, order, edit mode, per-host layouts); react-grid-layout still loads only with the Dashboard (checked from the build manifest).
- 4.0 fleet home: host cards stay the default; from 768 px up a dense table view is offered as a remembered choice (cards remain the only view below 768 px). Ordering is problems-first (offline → attention → healthy) and every card shows the shared `tileState()` icon. A per-host 24 h CPU heatmap loads `/api/history?host=<id>&range=24h` only when the user opens it — no per-host polling.
- 4.0 states: the loading skeleton is sized like the widget body it replaces (measured CLS on data arrival: 0.0007, target < 0.01), empty states name their next step, error cards keep their retry, the header shows "Updated N s ago" next to the live state, and alert toasts are calmer (card + error border) and sit above the bottom nav on phones instead of covering the header. All states are shown on `/demo/styleguide` and have tests.
- 4.0 accessibility: axe reports 0 serious/critical findings on every signed-in route in both themes at 390 and 1440 px (new `tests/e2e/a11y-4.spec.ts`); all buttons are at least 24×24 px (WCAG 2.5.8); Escape returns focus to its opener (header More menu, bottom sheet, host list); landmarks (banner / labelled navigation / main / one h1) hold at both widths; the geometry check at 390/768/1024/1440 is proven to fail on a planted overlap.
- 4.0 visual stability check: `scripts/visual/` shoots the 10 `/demo` screens in both themes with a fixed clock inside the pinned Playwright image, twice, and compares the two sets; a planted 2 px shift must fail. New CI job `visual`. It does not compare with a stored baseline.
- 4.0 showcase assets: the landing hero, README and Docker Hub images are fresh screenshots of the synthetic `/demo` in both themes (`docs/screenshots/4.0/`, made inside the pinned browser image by `scripts/visual/showcase.mjs`), plus a 1200×630 OG image (`client/public/og-image.png` + og/twitter meta) and a five-step demo-tour clip `demo-tour.webm` (197 KB, limit 1 MB). The old v3.1 screenshots nothing linked to anymore are removed. `/demo` also gets a dismissible five-step tour (`DemoTour`) that starts only in a real browser — `navigator.webdriver` is true under Playwright, so it never starts in tests or in the visual screenshots — and remembers dismissal in the isolated demo prefs.

### Changed
- 4.0 "Refresh" design system (approved direction "Console"): cool slate page and navy dark surfaces, 12 px radius, one soft shadow level on top-level cards, new `--pi-control-border` (WCAG 1.4.11 >= 3:1), `--pi-elevation` and `--pi-motion` tokens with `prefers-reduced-motion` support. Teal brand values are unchanged. Statuses now carry their own icon and colour (`StateBadge`), and one shared `tileState()` decides a host's state for every surface. A unit test computes the contrast of every token pair in both themes and pins the teal values.
- Preferences are version 3 (adds the sidebar section); v1 and v2 files still load and import, and per-host layouts are kept.

### Fixed
- Clock times are 24-hour everywhere (charts, alerts, quiet windows, deliveries).
- Installer: log lines can no longer land in the middle of the one-time agent token or admin password. This also made an installer test fail now and then.
- Charts: `withAlpha()` now converts hsl()/rgb()/hex (comma or space syntax) to canvas-safe `rgba()` — area fills render correctly when the CSS tokens arrive as `hsl()` (Vite dev server); unit-tested for all formats.

## [3.4.0] - 2026-12-15

### Added
- **Live channel** (`GET /api/stream`, server-sent events): an open page receives its values over one connection instead of polling for each card. A signed-in dashboard drops from 23.2 to 1.2 requests per minute; cards are as fresh as before. The hub reads each value once however many tabs show it, and stops reading when nobody looks. Pause, Relaxed and Slow work as before, and alerts still arrive while paused. If the stream cannot open or goes silent (an old hub, a buffering proxy, a restart), the page polls as it did in 3.3 and keeps trying to reconnect.
- The stream needs a session, is limited to the read-only values the page could already request, and never extends the session. Signing out or changing the password ends it at once; an expired session loses it within 25 seconds. At most 4 streams per session; a hidden tab closes its stream.
- History charts: a crosshair synced across the charts of a host, drag to zoom with a reset button (the zoom survives new samples), a data-table view and a text summary for screen readers.
- `/demo?hosts=N` shows a synthetic fleet of 4 to 100 hosts; other values are clamped.
- Performance harness (`npm run perf:lab`, `npm run perf:render`): LCP, TBT, scripted INP, heap and CSP reports on `/demo` at 4x CPU and Fast 3G, requests and bytes per minute on a signed-in dashboard, and React commits per poll. `perf/baseline-3.3.0.json` is the reference; the CI job `perf-lab` uploads a report and is not a gate.

### Changed
- History charts are drawn with uPlot (canvas) instead of recharts. The chart chunk, loaded on demand, drops from 116.4 to about 24 KB gzip.
- Browser code validates API answers with `zod/mini`, and dialogs and the edit-mode widget list load on demand, and toasts right after the page. Initial JavaScript, gzip: `/` 100 to 89 KB, `/demo` 195 to 161 KB, `/dashboard` 187 to 154 KB. The bundle budgets are tightened to match.
- A poll no longer re-renders the whole dashboard: 2.86 to 2.00 React commits per 5 s, longest commit 182 to 67 ms.
- The All hosts page renders more than 30 hosts in batches while scrolling.
- `/assets` files are precompressed at build time and served as Brotli or gzip, so installs without a compressing proxy get them too. `/api` stays `no-store` and no longer sends an ETag.

## [3.3.0] - 2026-12-15

### Added
- OpenAPI 3.0 document (`docs/openapi.json`), generated from a Zod route registry; E2E validates every JSON response against it.
- `docs/CONFIG.md` and `.env.example` are generated from one environment schema. Startup lists every invalid variable at once.
- `PIDECK_DB_POOL_MAX` (default 10) for the hub's one shared PostgreSQL pool.
- Weekly StrykerJS mutation tests for the security-critical server modules.

### Changed
- Node 24 LTS is the toolchain baseline; Node 22 to 24 are supported.
- Tailwind 4, with no visual change.
- One PostgreSQL driver (`pg`); `postgres` removed. pm2 is called through its CLI, so a pm2 install needs `pm2` on `PATH`.
- Stricter TypeScript and ESLint rules, a dead-code gate, and sharded E2E in CI.

### Fixed
- Notification requests have one total deadline that includes DNS.
- Demo: disk sizes were a million times too large ("110,100 TB") and the NVMe temperature showed "°C" twice.
- Power status answers `available: false` when `vcgencmd` fails.
- The installer and uninstaller flush their log output before they exit.

## [3.2.1] - 2026-12-06

### Fixed
- **Docker: the hub described its container, not the host.** With `compose.host.yaml` the hub showed the container id as hostname, the image's Debian as OS, the container's IP, no network interfaces or listening ports (the image has no `ip` or `ss`), one filesystem mounted at `/etc/hosts`, and a reboot check that always said "up to date". It now reads the host through read-only mounts as the unprivileged container user: the host's network namespace and mount table from `/host/proc/1/{net,mounts}`, the hostname and OS from `/etc/hostname` and `/etc/os-release` (new mounts in `compose.host.yaml`, `PIDECK_HOST_ETC`), and the size of the host filesystem that holds `/etc` through `statfs`. History disk usage follows the same filesystem. `PIDECK_HOSTNAME` overrides the name. The reboot check answers `available: false` in a container, and the image sets `PIDECK_DISABLE_SYSTEM_UPDATE=1` (apt cannot update the host from a container). Native installs are unchanged, except that listening ports now fall back to `/proc/net` when `ss` is missing.
- CI boots `compose.yaml` + `compose.host.yaml` and checks that hostname, OS, root filesystem, ports, interfaces and the reboot check describe the runner.

### Documentation
- README › "Native install or Docker: what you see": what each install shows, and why the container cannot see Docker, pm2, cron, systemd, host logs, NVMe, firewall or the reboot status.

## [3.2.0] - 2026-12-06

### Added
- **Uptime Kuma push channel**: a third notification channel type, `kuma`. Paste a Kuma *Push* monitor URL; PiDeck moves the token into the masked channel secret and keeps only `…/api/push/`. At the end of every sampler tick (inside the advisory lock, so one hub pushes) it pushes `status=down` while any alert is open on a host outside a quiet window and `status=up` otherwise, with up to three alerts in `msg`. Kuma notifies through its own channels, and a stopped hub turns the monitor red because the pushes stop. Kuma channels skip the per-event flow; their delivery log records `state` rows only when the state or the set of open alerts changes, or when pushes start or stop failing. Settings panel option with help text, synthetic Kuma channel in `/demo`, docs in INSTALL.md › Alert notifications. No migration (the channel type column is free text).

### Fixed
- **`compose.yaml` could not start**: the PostgreSQL 18 image refuses a volume at `/var/lib/postgresql/data`, so the production stack never became healthy. The volume now mounts at `/var/lib/postgresql`. CI's `docker` job now boots `compose.yaml` + `compose.host.yaml`, restarts it and checks that the data survived (until now it only booted the volume-less demo stack).
- **docs/INSTALL.md**: `/healthz` answers `204` (not `{"ok":true}`), and plain-HTTP login uses `PIDECK_INSECURE_HTTP=1` (there is no `COOKIE_SECURE`).

### Documentation
- **`docs/DOCKERHUB.md`**: the Docker Hub overview for `0xwulf/pideck` (quick start, production compose, host metrics, agents, verification), with absolute screenshot URLs.

## [3.1.0] - 2026-12-06

### Added
- **Real in-browser synthetic demo (`/demo`)**: Replaces the static preview with the real PiDeck SPA backed by a pure deterministic 4-host fleet model (`shared/demo-fleet/`), zero `/api/*` network calls, and isolated `pideck.demo.*` storage.
- **Hardened multi-arch Docker image & Compose stacks**: Adds digest-pinned non-root (`UID 10001`, `tini`, `read_only`, `cap_drop: [ALL]`) `Dockerfile`, `compose.yaml`, `compose.host.yaml` (`PIDECK_PROC_ROOT`/`PIDECK_SYS_ROOT`), and zero-config 4-host `compose.demo.yaml` powered by `PIDECK_AGENT_FIXTURE` synthetic agents. Release workflow gates multi-arch publish behind Trivy `CRITICAL,HIGH` scans on both `amd64` and `arm64`, plus a CycloneDX SBOM and GitHub artifact attestation.
- **Alert notifications (Webhook & ntfy)**: Adds `notification_channels` and `notification_deliveries` (migration `0005`), Settings › Notifications UI, HMAC-SHA256 webhook & ntfy adapters, quiet-window suppression, deduplication, bounded retries, per-channel rate limiting, and a DNS-pinned SSRF egress guard (`PIDECK_NOTIFY_ALLOW_PRIVATE=1` opt-in for RFC1918/ULA).
- **90-day hourly history rollups**: Adds `historical_rollups` (migration `0006`, `PIDECK_ROLLUP_DAYS` default 90), UTC-safe hourly avg/max aggregation under non-UTC PostgreSQL timezones, automatic backfill and retention pruning, and `7d`/`30d`/`90d` chart ranges preserving outage gaps.
- **Virtualized log viewer**: Virtualizes both local and remote log panes with `@tanstack/react-virtual` (≤ 300 DOM nodes on 50,000-line logs), wrap toggle, `Enter`/`Shift+Enter` match navigation with counter, and follow auto-pause with a "Jump to latest" pill.
- **UI polish**: Inline 1h SVG KPI sparklines, auto-hidden unavailable hardware widgets with restore notice, tightened card heights, header tooltips and `<1280px` More menu, mobile tab fade & active-tab scroll-into-view, cadence-grouped filterable Cron manager, Mounts pseudo-filesystem toggle, non-overlapping `/hosts` cards positioned above admin panels with CPU sparklines and sorting, and Landing "Try it 3 ways" band.
- **Quality & security gates**: Adds `npm run check:leaks`, `npm run check:bundle` per-route JS budgets, ESLint architectural import boundaries (`client ↛ server`, `shared ↛ client/server`, `agent ↛ db/storage/runtime`), `@vitest/coverage-v8` floor enforcement in CI, and `tests/unit/api-docs.test.ts` route-documentation guard.

### Changed
- **First-load performance**: Route-splits Landing, Login, Demo, AuthenticatedApp, lazy tabs, and lazy Recharts (`HistoryChartCanvas`), cutting Landing initial JS by 67% (~303 KB → ~98 KB gz) and rendering `/` immediately for signed-out visitors.
- **Polling & process telemetry**: Replaces `ps` forks with a `/proc/<pid>/stat` two-snapshot current `%CPU` delta reader and adds IntersectionObserver visibility gating, aligned polling ticks, and offline-host backoff (−71% steady-state req/min, −88% payload/min).
- **Server modularity**: Splits `server/routes.ts` into domain route modules (`auth`, `apps`, `cron`, `hosts`, `notifications`) and `server/services/system.ts` into `server/services/system/*`, separates dev-only `server/vite.ts` from production `server/static.ts`.
- **Dependencies**: Updated minor/patch dependencies, upgraded `postgres` to `^4.2.0` and `dockerode` to `^5.0.1` (`@types/dockerode` `^4.0.2`).

### Fixed
- Fixed `/hosts` card layout overlap where action buttons overflowed into adjacent tiles and page footer.
- Fixed active log sidebar item color contrast to pass WCAG 2.0 AA (`4.5:1`).
- Fixed `HostSwitcher` Escape-key race condition by binding focus and keydown handling synchronously in `useLayoutEffect`.
- Scrubbed public repository files and screenshots of internal hostnames, LAN IPs, and personal paths.
- Alert Notifications panel now uses the PiDeck theme tokens (it used class names that do not exist here, so it rendered off-theme in dark mode) and matches the width of the other Settings cards.

### Documentation
- Shorter README with new light-mode screenshots of the synthetic demo; removed the 3.6 MB hero GIF/WebM.

## [3.0.1] - 2026-12-02

### Security
- `websocket-driver` pinned to `^0.8.3` with an npm override (GHSA-c4gv-fww2-jp3r, GHSA-v36f-rjg3-3v46, GHSA-9g4r-f5gq-qjrr, GHSA-7487-9gcw-9w8w, GHSA-v674-7268-hvqh). It is a runtime dependency through `firebase-admin` → `@firebase/database` → `faye-websocket`.
- `ws` overridden to `^8.23.0`, now 8.23.1 (GHSA-37g9-w4hg-h9qr). pm2 7.1.2 pins `ws` to exactly 8.21.0.
- `fast-xml-parser` 5.12.0 → 5.12.1 (GHSA-7cfw-w2rf-f3jc, moderate, optional dependency through `@google-cloud/storage`). `npm audit`: 0 vulnerabilities.

### Changed
- Dependabot ignores major updates of `typescript` and `tailwindcss`. Both are planned migrations.

## [3.0.0] - 2026-11-29

### Added
- Added CI dependency auditing and secret scanning, plus tag-triggered release artifacts with checksums, an SBOM, and provenance attestations.
- Added protocol/capability-based hub and agent compatibility diagnostics, fleet status filters and stale-sample handling, configurable temperature and disk alerts, bounded quiet windows, inventory drift snapshots, redacted diagnostic bundle exports, and an isolated synthetic demo.
- Added architecture and refreshed API documentation for the hub/agent trust boundaries and fleet endpoints.

### Security
- Kept remote agents GET-only and database-free. Diagnostic bundle exports use an explicit field allowlist, log redaction, and bounded output.
- Added additive alert-policy, quiet-window, and fleet-inventory schema migrations while preserving the one-open-alert-per-host/type constraint.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.14.1] - 2026-11-26

### Security
- **`CRYPTO-002`: the installer no longer stores the admin password.** It is kept in the installer's temporary directory for the current run only (enough for the health check's login round-trip) and a generated password is printed once. A `~/.config/pideck/admin-password` file left by 2.14.0 or older is deleted on the next run (`shred -u` when available), after being used for that run's login check if it still matches. Later runs skip the login round-trip with a warning unless `--check-login` is given.
- **`CONTAINERS-002`:** host step closed as an accepted risk for installs whose service user is already in the `docker` group; the audit report explains when a read-only socket proxy still helps.

## [2.14.0] - 2026-11-26

Security hardening release from the 2026-11-26 full-stack security audit (#103, report in `docs/security/SECURITY_AUDIT_2026-11-26.md`).

### Behaviour changes
- **CSP enforces by default in production (`WEB-002`)**: `Content-Security-Policy` is now enforcing when `NODE_ENV=production` unless `CSP_REPORT_ONLY=true` is explicitly set; `X-Frame-Options` defaults to `DENY`.
- **Hub binds loopback by default in production (`CONTAINERS-001`)**: `PIDECK_BIND` defaults to `127.0.0.1` in production unless `PIDECK_INSECURE_HTTP=1` is set; `TRUST_PROXY` defaults to `false` when `PIDECK_INSECURE_HTTP=1`.
- **No default `admin`/`admin` auto-seeding in production (`SECRETS-003`)**: first-boot production startup refuses to auto-seed hardcoded default credentials and gates production API routes if a legacy default password is still active.
- **`SESSION_SECRET` ≥ 32 characters required in production (`SECRETS-002`)**: missing, placeholder (`CHANGE_ME*`), or short (`< 32` chars) session secrets are rejected at startup in production; non-production falls back to an ephemeral random secret.

### Security
- **Authentication, sessions & access control**:
  - `AUTHN-001`: CLI `set-admin` password reset now clears `user_sessions`.
  - `AUTHN-002`: `POST /api/auth/change-password` now enforces login rate-limiting, lockout, and session ID regeneration before revoking other sessions.
  - `AUTHN-006`: `express-session` `proxy` option aligns with resolved `trustProxy()`.
  - `AUTHN-007`: Firebase ID token verification passes `checkRevoked = true`.
  - `AUTHN-008`: `agentAuth` replaces full-map `clear()` on cap overflow with expired/oldest-entry eviction.
  - `AUTHZ-001`, `AUTHZ-002`: replaced prefix-based login bypass with exact-path matching, attached explicit `requireAuth` on privileged hub routes, and removed shadowed duplicate `GET /api/pm2/processes`.
  - `LOGIC-003`: enforced login lockout in `APP_PASSWORD`-only / missing-admin-row mode.
- **DoS, ReDoS & API surface**:
  - `API-001`: capped `rateLimitLogin` and `loginLockout` maps (10k entries, O(1) eviction), throttled lockout `prune()`, and validated `CF-Connecting-IP` with `net.isIP()`.
  - `API-002`: added bounded per-IP and global rate limiting to `POST /csp-report`.
  - `API-004`, `API-005`, `API-006`: added short TTL caching on `/api/health`, `/api/metrics/nvme`, and `/api/power-status`; rejected unknown `hostLogs` IDs before bypassing cache; removed PID disclosure from `X-PiDeck-Instance` and gated `maintenance.dbMigrationsPending` behind auth.
  - `INJECTION-001`, `INJECTION-002`: hardened log-filter `hasNestedQuantifier()` against ReDoS bypasses, capped hub log lines to 8 KB, and fixed quadratic backtracking in `redactLine`.
  - `LOGIC-004`: bounded concurrent detached spawns in `POST /api/cron/run`.
- **Web, CSP & CSRF**:
  - `WEB-001`: removed `*.firebaseapp.com` / `*.firebaseio.com` CSP wildcards in favor of the configured Firebase auth domain.
  - `WEB-003`: added restrictive `Permissions-Policy` header.
  - `WEB-004`: tightened `sameOriginAllowed` to enforce `Sec-Fetch-Site` and full scheme+host origin matching.
- **Logging, privacy & crypto**:
  - `LOGGING-001`, `LOGGING-002`, `LOGGING-003`, `LOGGING-004`: stripped ANSI/control chars from logged untrusted strings, masked 5xx and `smartctl` stderr error messages, added structured security audit logs for auth/mutation/log-read events, and extended `redactLine` for `Cookie`/`Set-Cookie`, `private_key`/`session_id`, and PEM blocks.
  - `CRYPTO-003`: added startup warning for non-loopback `http://` URLs in `PIDECK_HOSTS`.
  - `SECRETS-004`, `SECRETS-005`: expanded `.gitignore` for `.env.*`, Firebase service accounts, keys, and DB dumps; scrubbed example/template/doc placeholders.
- **Containers, infrastructure, installer & CI/CD**:
  - `CONTAINERS-002`: added `PIDECK_DOCKER_SOCKET` / `PIDECK_AGENT_DOCKER_SOCKET` / `DOCKER_HOST` support and documented Docker socket proxy usage.
  - `DEPS-002`, `INJECTION-003`, `INFRA-005`: hardened NodeSource temp-dir handling with `mktemp -d` + cleanup trap, validated `PIDECK_DB_NAME`/`PIDECK_DB_USER` before `psql`, and prevented plain-HTTP agent auto-binding to public IPv4 without explicit `--agent-bind`.
  - `INFRA-002` (partial): added safe baseline systemd sandboxing (`PrivateTmp`, `LockPersonality`, `RestrictRealtime` on hub; additional read-only directives on agent) while preserving setuid `sudo` compatibility for `--sudoers`.
  - `INFRA-003`: hardened nginx templates with TLS 1.2/1.3, `ssl_session_tickets off`, `server_tokens off`, security headers, and conditional `$connection_upgrade`.
  - `CICD-001`, `CICD-003`, `CICD-005`: added `--ignore-scripts` to CI `npm ci`/`npm install -g`, added `github-actions` to Dependabot, and pinned CI `postgres:18` service image to an immutable `@sha256` digest.

### Upgrade notes
- Hub only. Agents stay on 2.13.x and continue working unchanged.

## [2.13.3] - 2026-11-24

### Changed
- **PiDeck has its own domain: [pideck.dev](https://pideck.dev/).** The canonical URL, `og:url`, sitemap, robots.txt `Sitemap` line and README demo link point there (#101). `pideck.example.com` now redirects to it with a 301.

### Added
- **About shows the website**: a "Website" entry links to pideck.dev, above the GitHub repo. The About e2e test checks the link.

## [2.13.2] - 2026-11-24

### Fixed
- **Landing page install commands are keyboard-scrollable**: at phone width the command block scrolls sideways, but it could not take focus, so keyboard users could not scroll it (axe `scrollable-region-focusable`). It now takes focus. The landing e2e tests at 390 px run axe in both themes.

## [2.13.1] - 2026-11-23

### Added
- **`PIDECK_BIND`**: the hub's listen address. Default `0.0.0.0`, so `install.sh --lan-http` installs are unchanged; set `PIDECK_BIND=127.0.0.1` when a reverse proxy on the same host is the only client, so the port is not reachable from the network even without a firewall. Validated like `PIDECK_AGENT_BIND`; an invalid value stops startup with a clear error.

## [2.13.0] - 2026-11-23

### Added
- **Public landing page on `/`** for signed-out visitors: what PiDeck does, a dashboard preview drawn with theme tokens and demo data (no images, so it follows light/dark and never shows a real host), the install commands and a Sign in button. Signed-in users still go straight to `/dashboard`, and signed-out deep links still go to `/login`. Lazy chunk (~4 KB gzip), same-origin only.
- The PiDeck title on the login page links back to `/`.

## [2.12.1] - 2026-11-23

UI density and cleanup from the 2026-11-23 audit. No new features.

### Fixed
- **Filesystem Usage is readable on phones**: the Mount column was squeezed to 0 px at 390 px wide; Free and Size now hide below the `sm` breakpoint.
- **No more 1 MB `/run/credentials/*` rows** in Filesystem Usage: the tmpfs filter now matches the filesystem type, not the device name (snap `squashfs` mounts are hidden too).
- **All hosts tiles say "last seen" once** (offline and wrong-token tiles repeated it up to three times).

### Changed
- **Less empty space above the tabs** (a leftover 64 px offset from the old fixed header) and banners line up with the content column.
- **Apps**: the Docker or pm2 card spans the full width when the other is absent, with denser container rows; the copy-name button has an accessible label.
- **Settings**: the Change Password card matches the Dashboard card's width and heading.

### Removed
- Unused `ui/scroll-area`, `ui/table` and `use-mobile` modules and the `@radix-ui/react-scroll-area` and `@tailwindcss/vite` dependencies; the unlisted `nanoid` import (now `crypto.randomUUID`); the dead `@assets` alias.

## [2.12.0] - 2026-11-22

Platform upgrades from the Dependabot backlog. No feature changes.

### Changed
- **Express 5** (5.3) with `@types/express` 5: routes use path-to-regexp v8 syntax (`/{*splat}`, `/api/hosts/:id/{*rest}`, `/api/hosts/{*rest}`) with the same matching as before. The host proxy still hands the raw `req.originalUrl` to the allowlist; `/api/hosts/<id>` without a path still gets the 404 catch-all and non-GET still gets 405 (#87).
- **React 19** (19.3) with matching `@types/react` / `@types/react-dom` (#88).
- Dependency updates: the minor/patch group (radix-ui, tanstack-query, drizzle-orm 0.45.4, pg 8.23, wouter 3.13, Playwright 1.65, Tailwind vite 4.3, firebase 0.16.7/1.13.11 matching the firebase 13.4 bundle …), vitest 5.1.1, jsdom 31, lucide-react 1.x (#73, #74, #85, #86).

### Security
- Dependabot alerts closed (dev tooling): postcss-selector-parser 6.1.6 and esbuild 0.25.12 for drizzle-kit's loader, via overrides (#89). `npm audit`: 0.

### Upgrade notes
- Hub only. Agents keep working unchanged; update each one with `./scripts/install.sh --update` on the agent host (prebuilt-bundle agents: rebuild the bundle and re-run `--agent --prebuilt`, see docs/INSTALL.md › Updating an agent) when convenient.

## [2.11.0] - 2026-11-13

PD-16, PD-17 and PD-18, the last findings of the 2026-11-13 audit.

### Security
- **Sign-ins are logged** (PD-17): one `[auth] sign-in method=… result=… ip=…` line per attempt, with the email for Google, never the password.
- **The password lockout is per address** (PD-17). Five wrong passwords lock the address they came from for 15 minutes. Before, they locked password sign-in for everyone, so anyone could lock the operator out. Google sign-in was never affected.
- **Sessions have an absolute lifetime** (PD-18): `PIDECK_SESSION_MAX_DAYS` (default 30) after sign-in, even in a tab that keeps polling. Sessions from before this version start their clock on first use, so nobody is signed out by the upgrade.
- **A Google session ends when its email leaves `FIREBASE_ALLOWED_EMAILS`** (PD-18), or when Google sign-in is turned off, at its next request.
- **Changing the password ends every other session** (PD-18).
- **The hub's own logs are redacted** like the agents' (PD-16): values that look like tokens, passwords or credentials are replaced with `[REDACTED]` before the filter sees them, and the viewer shows how many.

### Fixed
- **Local logs show whole lines and say when older ones were cut** (PD-16). The 1 MB cut could start with half a line and `tail=5000` could quietly return fewer lines. Reads now use the agents' reader, and the viewer shows a "Truncated" note when older lines were not read.
- **Opening a log no longer rescans every log source** (PD-16): the list is cached for 5 seconds.
- **After signing in, the default-password warning and the migration banner show without a reload** (PD-18).

### Changed
- `AGENTS.md`: the admin password is the database hash, plus `APP_PASSWORD`/`APP_PASSWORD_FILE`; `PIDECK_PASSWORD` and `ADMIN_PASSWORD` were never read.

## [2.10.5] - 2026-11-13

PD-19 and PD-20 from the 2026-11-13 audit.

### Fixed
- **The temperature alert no longer flaps** (PD-19). It opens after two samples in a row above 70 °C and resolves only at or below 67 °C; in between nothing changes. A host hovering around 70 °C opened and resolved an alert, with a toast, every minute.
- **One slow request no longer marks a remote host offline** (PD-20). When a single proxied request runs out of time (for example a slow `ufw status`), the hub answers 504 and the card says "<host> didn't answer in time; trying again". The host's status is left to the regular status check, which (like the sampler) still treats a host that doesn't answer as offline. Refused connections are offline as before.

## [2.10.4] - 2026-11-13

PD-21 from the 2026-11-13 audit.

### Added
- **CI**: `.github/workflows/ci.yml` runs on every pull request and push to `main`: typecheck, `check:theme`, `check:shell`, the unit tests including the real-Postgres ones (PostgreSQL 18 service, as in production) and a production build. Playwright still runs on hub.

### Changed
- **`/api/health` checks something**: one `SELECT 1` (2 s budget) and the schema state; 200 when both hold, 503 otherwise. It used to answer hard-coded `true` values.
- **`npm run check:theme` passes**: the Google logo's brand colours are one constant marked `theme-ok`.
- The package is named `pideck` (was `rest-express`); `@types/*` and `dotenv-cli` moved to development dependencies, which trims the `--prebuilt` bundle.
- `server/AGENTS.md` describes the current route pattern and both registrations (hub behind auth, agent allowlist) instead of the deleted `mounts.ts`.

### Removed
- Dead code: six route files nothing imported (`memory`, `filesystem`, `mounts`, `topProcesses`, `cpuFreq`, `firewall`), the back-compat stubs in `server/routes/compat.ts`, `SystemService.getLogFiles`/`getLogFileContent`, and `grepArgs`/`parseTail` in `server/services/log-filter.ts`.

## [2.10.3] - 2026-11-13

PD-12, PD-13 and PD-14 from the 2026-11-13 audit.

### Security
- **Security headers are sent** (PD-12). The helmet setup existed but was never installed: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options`, `Cross-Origin-Opener-Policy: same-origin-allow-popups` (Google sign-in uses a popup) and more. `Strict-Transport-Security` (180 days, this host only) is sent when the session cookie is Secure, so never to a plain-HTTP LAN install.

### Fixed
- **Hashed assets are cached for a year** (PD-13). A plain static mount ran before the `/assets` handler, so bundles left the origin with `max-age=0`. There is one static mount now: `/assets` one year and `immutable`, HTML `no-cache`, other files one hour. A missing asset is a 404 instead of the page.
- **The Firebase SDK loads only on the login page** (PD-13), as its own chunk, fetched as soon as Google sign-in is known to be on. The main bundle is about 95 KB smaller.
- **An unknown `/api/...` path answers a JSON 404** (PD-14) instead of the HTML page with 200. The two SPA fallbacks are now one.

## [2.10.2] - 2026-11-13

### Fixed
- **The "reboot required" banner no longer pulses as a whole.** Fading the red background took its text below AA contrast for half of every cycle (found by the E2E accessibility checks once the stale-alert toast was out of the way). Only a small dot pulses now, and not at all with reduced motion; the banner is announced as a status.

## [2.10.1] - 2026-11-13

PD-22 from the 2026-11-13 audit.

### Fixed
- **Alerts of removed hosts resolve**: when the hub starts, open alerts of a host that is no longer in `PIDECK_HOSTS` are resolved (and logged). Nothing polls such a host, so its "offline" alert stayed open forever and showed as a red toast on every page load.
- **The red toast is readable in the light theme**: `--destructive` is red-700 instead of red-500 (white text was 3.8:1, below AA).
- **The toast's close button has a name** ("Dismiss notification") for screen readers.

## [2.10.0] - 2026-11-13

The seven medium findings of the 2026-11-13 audit (PD-04 to PD-09, PD-11). With 2.9.3 and 2.9.4, every high and medium finding is closed.

### Changed
- **Metrics come from `/proc` and `/sys`** (`server/services/proc.ts`), for the live tiles and the history sampler alike:
  - **Disk I/O counts whole physical disks only.** Partitions, zram, md and dm were added on top before, so the rates were about double.
  - **Network counts physical interfaces only.** Bridges, veths, `docker0` and WireGuard repeated the same traffic two or three times.
  - **The CPU tile shows busy time** (everything but idle and iowait), the measure the history chart always used. It showed user time only, from one sample of `top`.
  - Memory is `MemTotal − MemAvailable` everywhere; hostname, kernel, architecture and uptime come from Node; the OS name and primary IP are cached.
  - One dashboard poll starts 1 process (`ps`) instead of about 25.
- **History keeps its row when one counter misbehaves**: a counter going backwards drops only that metric for the interval. Before, a container restart (its veth disappearing) left a one-minute hole in every chart.
- **Sessions cost less**: the session middleware covers `/api` only, and the store is touched at most once a minute per session instead of on every request.
- **Update system runs in the background**: the request returns at once, the output goes to `~/logs/pideck-system-update-<stamp>.log` (visible on the Logs tab), and the dashboard reports the result when it ends. The job survives a PiDeck restart, cannot hang on a package question (it fails for that package instead), has no output limit, and only one can run at a time. `GET /api/system/update` reports its state.
- **Cron › Run asks first** and starts the job the way cron would: cron's shell and environment plus the crontab's variables (not PiDeck's environment, which holds secrets), `%` handled as cron does, output to `~/logs/pideck-cron-run-<stamp>.log`. A job still running after 10 s is reported as started, not as failed.
- **About**: the version links to its GitHub release tag and the release date comes from `package.json` (`releaseDate`); it had said "September 2026" since 2.0.

### Fixed
- **Crontab parsing**: tabs and repeated spaces, leading whitespace, `NAME=value` lines (no longer listed as jobs) and `@reboot`-style schedules.
- **Follow on the hub's Logs tab works**: it refreshes the tail every 3 seconds (paused while the tab is hidden). It was a stub that showed "not yet available".
- **Switching logs quickly** can no longer show the previous log's content (late answers are dropped).
- **Process names with spaces** ("npm run build") no longer shift the CPU and memory columns of the process lists.

### Removed
- `server/routes/rasplogs.ts` (`/api/rasplogs/*`), unused by the UI since the Logs tab moved to `/api/hostlogs`, and the `/api/hostlogs/:id/follow` placeholder. This also closes PD-15 (a loose path check in those routes).

### Upgrade notes
- **Agents**: the disk and network fix is in the code that reads the counters, so a remote host's history is corrected once its agent runs 2.10.0. A 2.9.x agent keeps working with a 2.10.0 hub and simply reports the old sums.
- History rows written before the update keep their old (higher) disk and network values; expect a visible step in those two charts.

## [2.9.4] - 2026-11-13

The rest of PD-02 from the 2026-11-13 audit: `npm audit --omit=dev` now reports 0 advisories (was 11 after 2.9.3, 25 before).

### Security
- **zod 4.6.7** (was 3.25): fixes the memory-exhaustion advisory, which has no 3.x fix. With it `drizzle-zod` 0.8.3 and `@hookform/resolvers` 5.9.2. The only code change: validation errors are read from `ZodError.issues` (`.errors` is gone in zod 4); the `errors` field of the 400 responses is unchanged. The client runs zod with `jitless: true`, set in `shared/zod.ts`, which every browser file that builds schemas imports `z` from: zod 4 otherwise probes for `eval`, which the enforced CSP blocks and reports on every page load.
- **`firebase` replaced by `@firebase/app` 0.16.2 and `@firebase/auth` 1.13.6**, the exact versions `firebase` 12.19.0 shipped. The login page only ever used these two; the meta package also installed Firestore with a vulnerable `@grpc/grpc-js` that has no fixed release upstream.
- **`firebase-admin` 14.5.1** plus two npm overrides for its optional Firestore client, which PiDeck never loads: `google-gax@5` gets `rimraf` 6.1.4 (and with it fixed `glob` and `minimatch`), and `gaxios` 7.0–7.3.0 resolves to 7.3.1.

### Added
- **Dependabot** (`.github/dependabot.yml`): weekly npm updates, minor and patch grouped into one PR.

### Known
- 6 moderate advisories remain in development tools only (`esbuild` inside drizzle-kit, `postcss-selector-parser` inside `@tailwindcss/typography`); their fixes are breaking downgrades.

## [2.9.3] - 2026-11-13

Fixes from the 2026-11-13 audit (PD-01, PD-02, PD-03, PD-10).

### Security
- **Cross-origin requests refused (CSRF)**: every state-changing `/api` request (system update, Docker and pm2 actions, cron run, login, logout, password change) must now come from PiDeck's own origin. The check compares the `Origin` header's host with the request's `Host` (`Sec-Fetch-Site` when there is no `Origin`); origins in `PIDECK_CORS_ORIGIN` stay allowed, and clients that send neither header (curl, `scripts/install.sh --check-login`) are unaffected. A refused request gets `403` and one `[security]` log line (`server/middleware/sameOrigin.ts`).
- **Session cookie is `SameSite=Strict`** (was `Lax`), and the server no longer parses form-encoded bodies.
- **pm2 actions take real process names only**: `POST /api/pm2/processes/:name/(stop|restart)` answers `400` for `all` (pm2 would stop every app on the host), `404` for a name pm2 doesn't run, and `409` when asked to stop PiDeck itself. pm2 and docker now run without a shell (`execFile`).

- **Dependencies**: `npm audit fix` — production advisories 25 → 11, none critical (`proxy-addr` 2.0.8, `body-parser` 1.20.9, `qs` 6.17.1, `pm2` 7.1.2, `follow-redirects`, `basic-ftp`). Left: `zod` 3 (the fix is the 4.x major) and the Firestore/gRPC and Google Cloud chains under `firebase` and `firebase-admin`, which PiDeck does not load (it uses Firebase Auth only).

### Fixed
- **Expired session in an open tab**: a `401` from any request now re-checks `/api/auth/me`, which sends the page to `/login` and stops the polling. Before, the dashboard stayed up with every card saying "Session expired" and kept polling until a manual reload. The session is also re-checked whenever the tab gets focus again (`client/src/lib/queryClient.ts`, `client/src/hooks/use-auth.ts`).

### Changed
- **Stop asks first**: stopping a container or a pm2 process on the Apps tab goes through the confirmation dialog.

### Removed
- `GET /api/auth/csrf`: it issued a token nothing ever checked.

## [2.9.2] - 2026-10-04

### Fixed
- **Network IP Detection**: Fixed primary IP resolution on Synology DSM hosts (NAS) by querying the kernel routing table (`ip route get 1.1.1.1`) and inspecting Node network interfaces (`os.networkInterfaces()`) prioritizing primary physical NICs (`eth0`). Resolves `127.0.0.1` fallback caused by BusyBox `hostname -I` unsupported flag on DSM (`server/services/system.ts`).

## [2.9.1] - 2026-10-04

### Fixed
- **CSP**: Added `https://apis.google.com` and `https://*.firebaseapp.com` to `connect-src` in Content Security Policy to prevent Google OAuth popup telemetry pings from being blocked during Sign in with Google (`server/security.ts`).

## [2.9.0] - 2026-10-04

Google Firebase Authentication (plan: [docs/plans/firebase-google-auth.md](./docs/plans/firebase-google-auth.md)): single-sign-on (SSO) via Google with hardware-backed MFA / Passkeys, strictly restricted to confirmed Google accounts on the server allowlist, with local password break-glass emergency login retained for offline / WAN-down resilience.

### Added
- **Google Firebase Authentication**: 1-click Sign in with Google on the login page via Firebase Web Client SDK with account selection prompt (`client/src/lib/firebase.ts`)
- **Backend Token Verification & Strict Allowlist**: `POST /api/auth/firebase-login` cryptographically verifies Google ID tokens via `firebase-admin` and enforces `FIREBASE_ALLOWED_EMAILS`. Non-whitelisted or unverified Google accounts are rejected with `403 Forbidden` (`server/services/firebase-auth.ts`)
- **Hybrid Session Model**: On valid Google authentication, the backend creates the existing secure Express session cookie (`pideck.sid`), keeping all downstream telemetry, WebSockets, and agent communications intact
- **Break-Glass Fallback**: The local admin password form remains functional and clearly accessible on `/login` under "Local Admin Password (Break-Glass)"
- **CSP Updates**: Extended Content Security Policy directives to allow Firebase and Google authentication domains under enforcement mode (`server/security.ts`)
- **Public Auth Config Endpoint**: `GET /api/auth/me` safely exposes client-safe Firebase configuration parameters dynamically at runtime without leaking server secrets

## [2.8.0] - 2026-09-30

Services (plan: [docs/plans/services-2.8.0.md](./docs/plans/services-2.8.0.md)): what actually runs each machine, on every host. The Apps tab knew only Docker and pm2, so the cloud VPSes (neither) showed nothing, and nginx, PostgreSQL, WireGuard, OpenClaw or Syncthing weren't shown anywhere.

### Added
- **Services card** first in the Apps tab of every host (hub and agents): the units in `PIDECK_SERVICES` (`user:<unit>` for user units, `Label=<unit>`), plus every failed unit (`PIDECK_SERVICES_FAILED`, on). Status, sub-state, since, restarts, memory; failed and not-found first; a Logs link when the agent has that unit's journal source
- **Service alerts**: a listed unit down for `PIDECK_SERVICE_ALERT_MINUTES` (3) raises `service:<unit>` (critical when failed/not found, warning when inactive) with a toast, resolved on the next good sample. Unlisted failed units show but never alert. No migration
- **"All hosts" overview chip** per host ("9/9 ok", "1 failed: …") that opens its Apps tab
- `GET /api/services` on the hub and every agent (`capabilities.services`); a compact form rides in the sample. Agents older than 2.8 say "update the agent"

### Changed
- Docker and pm2 cards collapse to one line on a host without them
- Journal log units and services share one unit-name rule (`server/services/unit-name.ts`)

### Security
- Read-only by design: only `systemctl show` and `systemctl list-units --state=failed` (plus `show -p Version`), via execFile with fixed argv behind a tested gate (17 refused shapes incl. start/stop/restart/enable/kill/set-property/edit); no shell, no sudo, no new groups. User units use the agent user's own manager (`XDG_RUNTIME_DIR`/`DBUS_SESSION_BUS_ADDRESS`, needs lingering)

### Verified (2026-09-30)
- Real systemd 259 (hub, pi-media, vps-west), 255 (vps-edge, vps-web) and 219 (Synology DSM: no restarts/memory, shown as "—"); user units from a system service; alias `sshd` → `ssh.service`; a typo shows "not found"
- Alert cycle live: `vnstat` stopped on vps-west → alert after ~3.9 min, resolved 43 s after restart
- Tests: unit 549 → 603 (21 need Postgres), E2E 123 → 128; eager JS +587 B gzip (the card is a 2.7 kB lazy chunk). Agent RSS 80–98 MB

## [2.7.1] - 2026-09-30

Remote logs for the cloud hosts. No change to the hub or agent code; the agents on vps-edge, vps-west and vps-web were configured through their `.env`, and the docs describe how.

### Added
- **Remote logs on the WireGuard agents**: syslog, auth, ufw and fail2ban on all three, nginx access/error where nginx runs, a few `~/logs` files, and journald units incl. user units (`user:openclaw-gateway`, `user:syncthing`, `user:edge-mail-listener`). The agent user joins `adm` for the `/var/log` files and the system journal
- [docs/INSTALL.md › Remote logs](./docs/INSTALL.md): an Ubuntu VPS example, and notes that an agent serves only the files listed in its `PIDECK_HOST_LOGS` (the hub's default nginx entries don't apply there) and how to raise `--memory-max` on a host already installed

### Changed
- vps-web's agent memory cap 128M → 160M (it idled at ~84 MB); peak with logs read: 62–76 MB on the three VPSes

## [2.7.0] - 2026-09-29

Cloud hosts over WireGuard (plan: [docs/plans/multi-host-2.7.0.md](./docs/plans/multi-host-2.7.0.md)): machines outside the LAN join as agents through a dedicated tunnel, so their agent port never faces the internet. No change to the hub or agent code; everything is in the installer and the docs.

### Added
- **Agents over WireGuard** ([docs/INSTALL.md › Agents over WireGuard (2.7)](./docs/INSTALL.md)): a separate `wg-pideck` interface, the VPS listens and the hub dials out, /32 `AllowedIPs` only; the agent binds to its tunnel address
- `install.sh --agent --after <unit>`: start the agent after (and pull in) e.g. `wg-quick@wg-pideck`; `--memory-max <size>`: hard memory cap (`MemoryMax=`, at least 96M). Both live in a systemd drop-in (`pideck-agent.service.d/10-install.conf`) that re-runs and `--update` keep and uninstall removes
- `--ufw-interface <iface>` with `--ufw-allow-from`: the agent rule only on the tunnel (`ufw allow in on wg-pideck from 10.20.0.1 …`); uninstall deletes exactly that rule
- `--prebuilt`: install an agent from a bundle (`dist/` + runtime `node_modules/`) built on another machine from the same commit, for small VPSes where `npm ci` and the build (~650 MB peak each) would crowd out the host's real job; `--update` is refused on such hosts (update = pull, new bundle, re-run)

### Changed
- The agent installer refuses a bind address the machine doesn't have (a dry run warns), and preflight warns on an architecture other than aarch64/x86_64. First x86_64 agent installs (Ubuntu 24.04 and 26.04, Node 22 and 24)
- Tests: installer 151 → 188

## [2.6.1] - 2026-09-29

Small follow-ups from the 2.6.0 rollout.

### Added
- **Download the viewed log**: a download button left of the pin in the Logs viewer (local and remote) saves exactly the lines on screen — remote ones already filtered and redacted by the agent — as `<host>-<source>-YYYYMMDD-HHMM.log`, in the browser (no new endpoint). Replaces the local viewer's unlabelled download button
- `PIDECK_HOST_TIMEOUT_<ID>` (1–9 s, default 5): more time for one slow host (e.g. a NAS during a media library scan), for its samples and proxied requests; the sampler's "skipped" line names each host's timeout

### Fixed
- Remote-log audit lines: logged when a (host, source, user, ip) is first read, then at most every 10 minutes with `polls=N`; errors always (an open log used to write a line per poll)
- The header stays on one line with the host switcher at 1024–1440 px: no "Raspberry Pi Admin" subtitle when several hosts are configured, compact uptime ("Up 5d 23h", full text as tooltip, from 1280 px)
- `npm run build` no longer deletes the running server's lazily loaded chunks: esbuild writes a metafile and `scripts/prune-dist.mjs` keeps the current and the previous build's chunks
- `install.sh --update` continues with the pulled installer when the pull changed it (one re-exec, same log, no second backup or pull), so installer fixes apply in the same run
- Tests: unit 533 → 549, installer 145 → 151, E2E 121 → 123

## [2.6.0] - 2026-09-29

Multi-host, phase H3 (plan: [docs/plans/multi-host-h3.md](./docs/plans/multi-host-h3.md)): logs from the machines at home, and the NAS as a host. LAN only; WireGuard and the cloud VPSes come in a later phase.

### Added
- **Remote logs** (read-only, opt-in per agent with `PIDECK_AGENT_LOGS=on`): the agent's `PIDECK_HOST_LOGS` files (now with `%Y`/`%m`/`%d` and newest-match `*` in file names), journald units (`PIDECK_AGENT_JOURNAL_UNITS`, `user:<unit>` for user units) and every Docker container (`PIDECK_AGENT_DOCKER_LOGS=on`). The hub's Logs tab shows them for any host whose agent offers logs; filters and pins per host; unreadable sources are listed with a hint
- **Redaction on the agent**, always on, before anything leaves the host and before filtering: Authorization headers, Bearer tokens, password/token/secret/api-key values (incl. JSON), and `user:password@` in URLs; redacted spans are highlighted
- **Docker logs** through the Engine API on the unix socket with exactly two allowed read-only calls (list containers, tail logs by id); every other request is refused before it is sent. No new dependency, no docker CLI
- The hub proxies logs with validated parameters (up to 2,000 lines / 1 MB) and writes an audit line per remote read
- **Synology DSM / x86**: CPU temperature from hwmon (coretemp, k10temp, …), DSM detection ("DSM 7.4.1"), "Not available on DSM" for NVMe/SMART, firewall, power and apt update, `PIDECK_DISK_MOUNT` for the disk tile (`/volume1` on a NAS), `deploy/dsm/start-agent.sh` and a "Synology DSM" section in the install guide
- History: 3-day and 7-day chart ranges when `PIDECK_HISTORY_HOURS` keeps them (averaged into 5- and 15-minute buckets)
- Installer: `--update` records the built commit in `dist/.build-commit` and prints it as the rollback target; `--check-login` (or `PIDECK_CHECK_LOGIN_FILE`) tests the login when the admin password was changed in the UI
- Tests: unit 397 → 533, installer 129 → 145, E2E 117 → 121 (remote logs against a real test agent and a fake Docker socket)

### Fixed
- Installer and uninstaller prompts were invisible (written to a silenced stderr); they now go to the terminal

### Upgrading
- Update agents first, then the hub (`./scripts/install.sh --update`; no database migration in this release). To turn on logs for an agent, add `PIDECK_AGENT_LOGS=on` and its sources to the agent's `.env` and restart it. On a Synology NAS follow "Synology DSM" in docs/INSTALL.md (the agent user needs the `docker` group for Docker logs and the `log` group for `/var/log/messages`)

## [2.5.0] - 2026-09-29

Multi-host, phase H2 (plan: [docs/plans/multi-host-h2.md](./docs/plans/multi-host-h2.md)). Every machine now gets what the hub already had: history charts, alerts, and data recorded even when no tab is open.

### Added
- **Schema migrations**: `migrations/` (drizzle-kit) applied by `npm run db:migrate` under an advisory lock, one transaction per migration. A database from 2.x is recognised and its baseline (`0000`) is only *recorded*, never run; `user_sessions` is never touched by any migration
- `install.sh`: fresh installs use `db:migrate` instead of `drizzle-kit push`; `--update` takes a `pg_dump -Fc` to `~/backups/` (`--no-db-backup` / `PIDECK_NO_DB_BACKUP` to skip), migrates before the restart, and on failure keeps the running build and prints the restore command. The hub serves with a "Database needs migrating" banner instead of crash-looping when migrations are pending
- **Per-host history**: the hub samples every host each minute in parallel (5 s per host, 10 s per tick); agents expose raw counters at `GET /api/agent/sample` (`capabilities.sample`) and the hub computes true one-minute averages, dropping intervals across counter resets. Retention `PIDECK_HISTORY_HOURS` (default 24, 1–168)
- **Per-host alerts** stored in a new `alerts` table (they survive a hub restart): temperature for every host, plus **offline** after `PIDECK_OFFLINE_ALERT_MINUTES` (default 5). Toasts name the host. An old agent or a wrong token is not "offline"
- **All hosts overview** `/hosts`: one tile per machine (status, CPU, temperature, RAM, disk, open alerts, last seen), click through to its dashboard; linked from the host switcher and the palette
- APIs: `GET /api/history?host=&range=`, `GET /api/alerts?host=<id|all>`, `GET /api/overview`; `/api/system/history` and `/api/system/alerts` stay as local aliases
- Tests: unit 336 → 397 (21 on a real Postgres with the prod time zone, `PIDECK_TEST_PG_URL`), installer 124 → 129, E2E 112 → 117

### Changed
- `historical_metrics` gains `host_id` (existing rows become `local`) and an index on `(host_id, timestamp DESC)`; timestamps are always written as UTC by the app (the column's database default is dropped)
- Remote dashboards show history charts and alerts; agents older than 2.5 show an amber "update the agent for history" state
- The old hand-written `migrations/0001_…sql` moved to `migrations/legacy/` (kept, never run); the redundant `idx_users_username` index is dropped

### Upgrading
- Update agents first (`git pull && ./scripts/install.sh --update --yes` on each), then the hub (`./scripts/install.sh --update`). The hub needs `pg_dump` of the server's major version

## [2.4.0] - 2026-09-28

Multi-host, phase H1 (plan: [docs/plans/multi-host.md](./docs/plans/multi-host.md)). One dashboard for several machines; guide: [Add another machine](./docs/INSTALL.md#add-another-machine-agent).

### Added
- **Agent mode** (`PIDECK_MODE=agent`): the same codebase as a read-only, JSON-only service with a fixed allowlist of metric endpoints. It needs a bearer token (only its SHA-256 is stored, compared in constant time), has no UI, no login, no database connection and no mutating routes, and binds to one address
- **Hub**: `PIDECK_HOSTS` registry, `GET /api/hosts` (status, version, last seen) and a read-only proxy `GET /api/hosts/:id/*`. The host comes from the registry only, the path must exactly match the allowlist, and forwarding uses the token only (no cookies), with a 5 s timeout, a 1 MB cap and JSON only. Failures show as calm offline/auth/bad-response states
- **Host switcher** in the header (status dots) and in the command palette, `g h` shortcut, `/h/:hostId/dashboard` and `/h/:hostId/apps` routes, per-host dashboard layout (prefs v2, v1 imports still work)
- `install.sh --agent` (token shown once, systemd `pideck-agent`, agent sudoers without apt-get, optional `--ufw-allow-from <hub-ip>`, `--rotate-token`), `install.sh --add-host` (tests the agent before writing `.env`), and agent support in `uninstall.sh` (removes only the ufw rule it added)
- Tests: unit 250 → 336, installer 69 → 124, E2E 100 → 112 (real local agents: online, wrong token, unreachable)

### Changed
- Server entry split into hub and agent with code splitting; the Postgres client, drizzle and the pm2 library load on first use (agent: about 84–92 MB RSS)
- Remote hosts show the live dashboard and a read-only Apps tab; history, Quick Actions, Logs, Cron and Settings stay the hub's own until H2
- `.env.bak.*` (installer backups, which contain secrets) are git-ignored

### Security
- An agent answers 401 before 404, so a caller without the token can't discover which paths exist. Wrong tokens are rate-limited per address; the correct token always passes and clears the count
- Tested live: pi-media's agent is reachable only from the hub (ufw), and other LAN hosts time out

## [2.3.0] - 2026-09-28

One-command install. Guide: [docs/INSTALL.md](./docs/INSTALL.md).

### Added
- `scripts/install.sh`: preflight table, `--dry-run` (changes nothing), PostgreSQL role/database, `.env` (only ever appended to, with a `.bak`), schema, admin password (prompted or generated; never left on `admin`), build, pm2 or systemd service, optional sudoers rule (`visudo`-checked), and a health check with a real login round-trip. Secrets never reach the terminal log. Idempotent re-runs
- `scripts/install.sh --update` (pull, rebuild, restart, health check, `dist` backup and a printed rollback command) and `scripts/uninstall.sh` (dry-run first)
- `deploy/`: systemd unit, sudoers and nginx templates; `ecosystem.config.cjs` works from any checkout path
- Configurable host: `PIDECK_HOST_LOGS` (extra log files, stable `id:` prefixes), `PIDECK_CORS_ORIGIN`, `PIDECK_NVME_DEVICE`, `PIDECK_INSECURE_HTTP` (plain-HTTP LAN mode with a visible warning), `PIDECK_CLOUDFLARE`
- Widgets for missing tools (vcgencmd, sensors, NVMe, ufw, pm2, docker) show "Not available on this host" instead of an error
- Installer test harness (70 checks, no root needed) and `npm run check:shell`; unit tests 214 → 250
- Tested for real on pi-media (Ubuntu 26.04 arm64, systemd): install, update, uninstall, refused and confirmed purge

### Changed
- `docs/INSTALL.md` rewritten (Node 22, PostgreSQL required, no `curl | bash`); `DEPLOYMENT.md` is a pointer; README install section
- CORS is same-origin by default (no hard-coded origin)
- Privileged commands run as `sudo -n` with exact command lines
- `npm start` no longer forces `PORT=5006`; `.env` is the single source of settings

### Security
- NVMe metrics endpoint now requires login (was public)
- Login rate limit no longer trusts a client-supplied `CF-Connecting-IP` header (only with `PIDECK_CLOUDFLARE=1`)
- `TRUST_PROXY=false` now really disables proxy trust
- `uninstall --purge` only drops the database/role the installer created, always needs a typed confirmation, and keeps backups unless `--purge-backups`

### Fixed
- PiDeck no longer starts a pm2 daemon on hosts that don't use pm2 (Apps tab and installer)
- Installer/uninstaller now see the root-only `/etc/sudoers.d/pideck`

### Upgrading an existing install
- Settings formerly passed by pm2 (`PORT`, `CSP_ENFORCE`) must be in `.env`; re-create the pm2 app with `pm2 delete pideck && pm2 start ecosystem.config.cjs && pm2 save`
- Host-specific log files (e.g. PiTasker) move to `PIDECK_HOST_LOGS`; use `id:Label=/path` to keep existing pins

## [2.2.0] - 2026-09-28

Third and final phase of the 2.0 GUI refresh (plan: `docs/plans/2.0-gui.md`, tag `2.0-p3`).

### Added
- Command palette (Ctrl/⌘+K or the header button): navigate, toggle theme/density/Edit mode, pause/resume, refresh, open or search logs, Update System. Loaded lazily (3.5 KB gzip chunk)
- Keyboard shortcuts with a `?` help sheet: `t` theme, `g` then `d`/`l`/`a`/`c`/`s` to switch tabs, `e` edit layout, `p` pause, `r` refresh. Inactive while typing or when a dialog is open; nothing destructive has a shortcut
- Log pins and saved filters: pin a log with its current filter; pins appear at the top of the log picker and in the palette, survive reloads and export/import, and are greyed out when the file is gone. `/logs?log=…&grep=…` opens a log directly
- About › Diagnostics line (version, prefs version, visible widgets, refresh state, density, last prefs reset) with a copy button
- Unit tests 172 → 214, E2E 77 → 100

### Changed
- Update System (Quick Actions and palette) and Settings › Reset all now ask for confirmation in a shared, accessible dialog (focus starts on Cancel)
- Below `sm` the header shows the logo tile only, to fit the palette button at 390 px

### Security
- `PIDECK_DISABLE_SYSTEM_UPDATE=1` makes `POST /api/system/update` return 409 without running apt; the E2E server sets it because it shares the prod host

## [2.1.1] - 2026-09-28

### Security
- Production dependencies have no known vulnerabilities (`npm audit --omit=dev`: 11 → 0; all dependencies: 22 → 4, the rest dev-only in drizzle-kit's bundled esbuild)
- Updated: express 4.22.3, tsx 4.23.15, esbuild 0.28.2, plus `npm audit fix` (body-parser, ws, postcss, nanoid, ip-address, systeminformation, protobufjs, @grpc/grpc-js, vite 8.3)
- `overrides` for transitive fixes: js-yaml ^4.3.2 (pm2), qs ^6.16.0 (express), uuid ^11.1.1 (dockerode)

### Changed
- `@vitejs/plugin-react` 4 → 6 (Vite 8 support) and `@types/node` 20.16 → 22 (matches the Node 22 runtime): `npm install` / `npm ci` no longer need `--legacy-peer-deps`
- Remote repository cleaned up: 68 merged or abandoned branches removed

## [2.1.0] - 2026-09-28

Second phase of the 2.0 GUI refresh (plan: `docs/plans/2.0-gui.md`, tag `2.0-p2`).

### Added
- Customisable dashboard grid (react-grid-layout, loaded as its own lazy chunk): **Edit** mode with drag grip, resize corner, keyboard Move up / Move down / Hide buttons; Esc or Done leaves it
- Show/hide widgets and Reset layout from the Edit toolbar or Settings
- Density setting (Comfortable / Compact) via `data-density` theme tokens
- Refresh speed in the header (Live / Relaxed / Slow), Pause/Resume and an always-visible "Paused" badge; manual refresh still works while paused
- Settings › Dashboard card: density, refresh speed, widgets, Reset layout, Export / Import of preferences (validated, inline error), Reset all
- Preferences are saved per browser (`pideck:prefs:v1`), sync across tabs, and fall back safely on corrupt or blocked storage
- Unit tests 131 → 172, E2E 55 → 77 (layout, refresh, settings/density, axe serious/critical check)

### Changed
- Below the `md` breakpoint the dashboard is a plain column in saved order (no grid handles)
- Each card has a single scroll container (the card body), keyboard-focusable when it overflows
- Below `sm` the header hides the key icon to fit 390 px

### Fixed
- Logs category count badge contrast in dark mode (4.24:1 → 10.40:1)
- Phone-width header overflow from the new Pause button

## [2.0.1] - 2026-09-27

### Security
- Logs: grep patterns can no longer be read as grep options (`--help`, `-v`, `-f<file>` are searched as text); the grep process is stopped when a live stream closes
- Logs: regex filters are length-capped and nested quantifiers such as `(a+)+` are rejected, so a filter can no longer hang the server; invalid regexes return 400

### Changed
- Log filters are plain text by default; wrap a pattern in `/…/` for a regex (e.g. `/error|warn/`)
- History and temperature alerts come from a 60s server-side sampler instead of browser polls: charts have no gaps when no tab is open, alerts fire with nobody watching, and `/api/system/info` no longer writes to the database
- Disk and network rates in history are true one-minute averages
- Graceful shutdown on SIGTERM/SIGINT

## [2.0.0-p1] - 2026-09-27

First phase of the 2.0 GUI refresh (plan: `docs/plans/2.0-gui.md`, tag `2.0-p1`).
P2 (layout, density, refresh) and P3 (power-user features) follow.

### Added
- Routed tabs: `/dashboard`, `/logs`, `/apps`, `/cron`, `/settings` are real URLs, so deep links and the back button work
- Widget registry (`client/src/widgets/registry.tsx`) with a shared frame and a per-widget error boundary ("Widget failed – Retry")
- zod schemas for every widget endpoint; a malformed response only affects that card
- Separate CPU, Memory, Temperature, Network, System Information, Top Processes, Thermal Sensors and Power Status widgets
- Chart time-range picker (15m / 1h / 6h / 24h), downsampled to ≤300 points with visible gaps where no data was recorded
- `--pi-accent-text` theme token for accent-coloured text and icons (AA in light and dark)
- E2E specs for navigation, error resilience, phone width and a live endpoint contract check

### Changed
- One data hook per resource instead of `useSystemData`; each tab polls only its own data
- Cards use theme tokens only; `check-theme-tokens.sh` enforces it
- `/` goes to `/dashboard`; `/change-password` goes to `/settings`
- Listening Ports scrolls through all ports instead of stopping at 10
- Firewall badge uses an outline style for dark-mode contrast
- About shows the version from `package.json`

### Fixed
- Chart timestamps read as UTC (were 8 h off in Taipei)
- Opening `/logs` in a browser showed raw JSON
- Thermal-zones and power-status API routes were never registered (widgets got 404)

### Removed
- Stub "Thermal & Power" card, `*-row` wrappers, `system-overview`, `resource-graphs`, `process-list`, the 12 hand-written fetchers

## [1.0.0] - 2025-06-20

### Added
- Initial release of PiDeck Admin Dashboard
- Real-time system monitoring (CPU, memory, temperature, network)
- System information display (hostname, OS, kernel, architecture, uptime)
- Log file viewer with real-time updates and auto-refresh
- Docker container management (start, stop, restart, status monitoring)
- PM2 process management and monitoring
- Cron job scheduler with manual execution capability
- Dark theme optimized for server administration
- Session-based authentication with bcrypt password hashing
- Responsive design for desktop and mobile devices
- RESTful API with Express.js backend
- React frontend with TypeScript and TailwindCSS
- Real-time data updates without page reload
- Tab-based navigation interface

### Security
- bcrypt password hashing for admin authentication
- Session-based authentication with HTTP-only cookies
- HTTPS-ready configuration for production deployment
- Localhost/LAN access restriction by default

### Technical
- Node.js/Express.js backend with TypeScript
- React 18 frontend with Vite build system
- TailwindCSS for styling with Shadcn/ui components
- TanStack Query for server state management
- Wouter for client-side routing
- Drizzle ORM with PostgreSQL support
- In-memory storage for development
- Shell command integration for system operations

[1.0.0]: https://github.com/hexawulf/PiDeck/releases/tag/v1.0.0
