# PiDeck

**Self-hosted Raspberry Pi and Linux fleet dashboard — live metrics, 90-day rollups, virtualized logs, alerts with webhook/ntfy delivery, Docker/PM2/systemd, and multi-host read-only agents.**

[![CI](https://github.com/hexawulf/PiDeck/actions/workflows/ci.yml/badge.svg)](https://github.com/hexawulf/PiDeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)](LICENSE)

**Current version: 3.0.1** · Live interactive demo: **[pideck.dev/demo](https://pideck.dev/demo)**

![PiDeck interactive walkthrough](docs/screenshots/v3.1/hero.gif)

---

## Try It 3 Ways

### 1. Instant in your browser (zero install, zero server calls)
Open **[pideck.dev/demo](https://pideck.dev/demo)** — the real PiDeck app running in-browser against a deterministic 4-host synthetic fleet (`hub`, `pi-media`, `vps-edge`, `nas`) with live metrics, alerts, logs, apps, cron, and `Ctrl+K` palette.

### 2. Local 4-host Docker Compose stack (zero config)
```bash
git clone https://github.com/hexawulf/PiDeck.git && cd PiDeck
docker compose -f compose.demo.yaml up -d
docker compose -f compose.demo.yaml logs hub | grep "Initial admin password"
# Open http://127.0.0.1:5006  ·  Tear down: docker compose -f compose.demo.yaml down -v
```

### 3. Bare-metal Raspberry Pi / Linux installer
```bash
git clone https://github.com/hexawulf/PiDeck.git && cd PiDeck
./scripts/install.sh --dry-run   # preview every action first
./scripts/install.sh             # install hub (systemd or pm2)
./scripts/install.sh --agent     # add a read-only agent on another Linux / DSM host
```
See [docs/INSTALL.md](docs/INSTALL.md) for Docker production stacks (`compose.yaml`, `compose.host.yaml`), reverse proxies, WireGuard agents, and Synology DSM setup.

---

## Highlights

| Area | What PiDeck 3.1 Delivers |
|---|---|
| **Live Dashboard** | Drag-and-resize 12-column grid, 1h inline SVG sparklines, auto-hidden unavailable hardware widgets, Comfortable & Compact density, light/dark semantic theme tokens |
| **Multi-Host Fleet** | DB-free read-only agents (arm64, amd64, Synology DSM), All Hosts overview with CPU sparklines, sort/filter, inventory drift tracking, and redacted diagnostic bundles |
| **90-Day History** | 1-minute raw samples (24h–7d) plus automatic UTC hourly rollups (`7d` / `30d` / `90d`) preserving outage gaps, safe under non-UTC PostgreSQL timezones |
| **Alerts & Notifications** | Hysteresis temperature/disk/service/offline alerts, per-host quiet windows, and **Webhook (HMAC-SHA256)** + **ntfy** delivery behind a DNS-pinned SSRF egress guard |
| **Virtualized Logs** | `@tanstack/react-virtual` log viewer (50,000+ lines at ≤ 300 DOM nodes), follow mode with scroll-up auto-pause + Jump-to-latest pill, `Enter`/`Shift+Enter` match stepping, secret redaction, pins |
| **Fast & Lightweight** | Route-split SPA (< 100 KB gz landing JS), visibility-gated & aligned polling, `/proc/<pid>/stat` live process delta reader (no `ps` fork), ~88 MB agent RSS |
| **Apps & Operations** | Docker containers, PM2 processes, read-only systemd service health, cadence-grouped filterable Cron manager, `Ctrl/⌘+K` command palette |
| **Hardened Container** | Multi-arch `0xwulf/pideck` (`amd64`/`arm64`), non-root UID `10001`, `tini`, `read_only: true`, `cap_drop: [ALL]`, Trivy-gated before publish |

---

## Screenshots (Synthetic Fleet)

| Dashboard (Dark) | Dashboard (Light) |
|---|---|
| ![PiDeck Dashboard Dark](docs/screenshots/v3.1/dashboard-dark.png) | ![PiDeck Dashboard Light](docs/screenshots/v3.1/dashboard-light.png) |

| All Hosts Overview | Virtualized Logs with Redaction |
|---|---|
| ![PiDeck All Hosts](docs/screenshots/v3.1/hosts-dark.png) | ![PiDeck Logs](docs/screenshots/v3.1/logs-dark.png) |

---

## Architecture

```mermaid
flowchart LR
  Browser -->|Same-origin HTTPS session| Hub[PiDeck Hub API & SPA]
  Hub -->|Hub-only Drizzle ORM| PG[(PostgreSQL 18)]
  Hub -->|Bearer SHA-256 · GET allowlist| Agent[Read-Only Agents]
  Hub -->|DNS-pinned HTTPS| Notify[Webhook / ntfy]
```

Full trust boundaries, sequence diagrams, and route contracts: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/API.md](docs/API.md).

---

## Security & Supply Chain

Every release publishes signed tags, `SHA256SUMS`, SPDX SBOMs, GitHub build provenance attestations, and Trivy-scanned multi-arch images (`0xwulf/pideck`).

```bash
# Verify release checksums
sha256sum -c SHA256SUMS

# Verify GitHub build provenance attestation on a release archive or container digest
gh attestation verify pideck-v3.1.0.tar.gz --repo hexawulf/PiDeck
gh attestation verify oci://docker.io/0xwulf/pideck@sha256:<digest> --repo hexawulf/PiDeck
```

Security policy and vulnerability reporting: [SECURITY.md](SECURITY.md) · Security reviews: [docs/security/](docs/security/).

---

## Development & License

```bash
npm ci && npm run dev
npm run check && npm run lint && npm run check:theme && npm run check:leaks && npm run check:bundle && npm run test:coverage
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md). Built by Erling Wulf Weinreich (0xWulf) · `dev@0xwulf.dev` · [MIT License](LICENSE).
