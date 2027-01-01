<div align="center">

# 🍓 PiDeck

**One dashboard for every Raspberry Pi and Linux box you run.**

Live metrics, 90-day history, logs, Docker and pm2, cron, and alerts to your phone.

[![CI](https://github.com/hexawulf/PiDeck/actions/workflows/ci.yml/badge.svg)](https://github.com/hexawulf/PiDeck/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/hexawulf/PiDeck?color=0f766e)](https://github.com/hexawulf/PiDeck/releases/latest)
[![Docker](https://img.shields.io/badge/docker-0xwulf%2Fpideck-0f766e?logo=docker&logoColor=white)](https://hub.docker.com/r/0xwulf/pideck)
[![License: MIT](https://img.shields.io/badge/license-MIT-0f766e.svg)](LICENSE)

**Current version: 4.2.1** · **[Try the live demo →](https://pideck.dev/demo)** · [Install guide](docs/INSTALL.md) · [Changelog](CHANGELOG.md)

| Light | Dark |
|---|---|
| ![PiDeck dashboard, light theme](docs/screenshots/4.0/dashboard-light.png) | ![PiDeck dashboard, dark theme](docs/screenshots/4.0/dashboard-dark.png) |

Watch the five-step tour in the demo: [demo-tour.webm](docs/screenshots/4.0/demo-tour.webm) (synthetic data, under 1 MB).

</div>

## Try it

- **In your browser:** [pideck.dev/demo](https://pideck.dev/demo) runs the real app on a synthetic 4-host fleet. No login, no server calls.
- **With Docker:** a hub, PostgreSQL and 3 synthetic agents on your machine.

```bash
git clone https://github.com/hexawulf/PiDeck.git && cd PiDeck
docker compose -f compose.demo.yaml up -d
docker compose -f compose.demo.yaml logs hub | grep "Initial admin password"
# open http://127.0.0.1:5006 · remove it all: docker compose -f compose.demo.yaml down -v
```

## What you get

- **Live dashboard:** CPU, memory, temperature, disks and network. Drag, resize or hide any widget.
- **Your whole fleet:** small read-only agents report to one hub. The Fleet page shows status, alerts and sparklines.
- **90-day history:** 24 h of raw samples, then hourly rollups for the 7d, 30d and 90d charts.
- **Alerts:** temperature, disk, service and offline alerts with quiet windows, sent to ntfy, a signed webhook or an Uptime Kuma push monitor. A 365-day history with filters and CSV export.
- **Fast logs:** files (packed `.gz` too), journald and Docker in a virtualised viewer with filters, follow mode and secret redaction. Search or download a whole file.
- **Audit log:** sign-ins, restarts, cron runs and changed settings, with who, when and from where. Export as CSV or NDJSON.
- **Apps and cron:** Docker, pm2, systemd services and readable cron schedules. Press `Ctrl/⌘ K` for the command palette.

| Fleet, cards | Fleet, table | Alerts |
|---|---|---|
| ![Fleet page, cards](docs/screenshots/4.0/fleet-cards-light.png) | ![Fleet page, dense table](docs/screenshots/4.0/fleet-table-light.png) | ![Alerts page](docs/screenshots/4.0/alerts-light.png) |
| **Logs** | **Apps** | **Command palette** |
| ![Log viewer](docs/screenshots/4.0/logs-light.png) | ![Docker and pm2 apps](docs/screenshots/4.0/apps-light.png) | ![Command palette](docs/screenshots/4.0/palette-light.png) |

Dark-theme versions of every screenshot live next to the light ones (`*-dark.png`), and `phone-light.png` / `phone-dark.png` show the 390 px layout.

## Install

1. **Hub** (the machine with the dashboard):

   ```bash
   git clone https://github.com/hexawulf/PiDeck.git && cd PiDeck
   ./scripts/install.sh --dry-run   # shows every step first
   ./scripts/install.sh             # PostgreSQL, build, service, admin password
   ```

2. **Agents** (every other machine): `./scripts/install.sh --agent --hub-ip <hub-ip>`. It prints a token once, plus the command to run on the hub. Agents need no database and use about 90 MB of RAM.
3. **HTTPS:** put the hub behind nginx or Caddy ([examples](docs/INSTALL.md#https-recommended-or-plain-lan-http)). Then sign in and change the admin password under **Settings**.
4. **Alerts:** under **Settings → Alert Notifications**, add an ntfy topic, a webhook or an [Uptime Kuma push monitor](docs/INSTALL.md#alert-notifications) and press **Send test**.

Update with `./scripts/install.sh --update`: it backs up the database and installs only a release signed with the release key. Coming from 4.2.0 or older, [read this first](docs/INSTALL.md#update-rollback-uninstall). For Docker in production, use [compose.yaml](compose.yaml) and the [Docker guide](docs/INSTALL.md#docker).

## Native install or Docker: what you see

The installer runs PiDeck as a normal service (pm2 or systemd). The Docker image runs it in an
unprivileged container: UID 10001, no capabilities, read-only filesystem, no Docker socket. With
[`compose.host.yaml`](compose.host.yaml) the container gets read-only access to the host's `/proc`,
`/sys`, `/etc/hostname` and `/etc/os-release`, and no more. So this is what the hub shows about
**the machine it runs on**:

| | Native (installer) | Docker + `compose.host.yaml` |
|---|---|---|
| CPU, memory, temperature, disk I/O, network traffic, top processes | ✅ | ✅ |
| Hostname, OS, IP addresses, listening ports, mounts | ✅ | ✅ |
| Disk usage | ✅ every filesystem | ✅ the root filesystem only |
| 90-day history, alerts, notifications, other machines via agents | ✅ | ✅ |
| Docker containers | ✅ | – no Docker socket ([opt-in proxy](docs/INSTALL.md#requirements)) |
| pm2 apps, cron jobs, systemd services, host logs | ✅ | – |
| NVMe health, firewall, Pi power status | ✅ (`--sudoers`) | – |
| Reboot-required notice, system update | ✅ | – |

The rows marked – need root tools, the host's sockets or the host's own programs, which a locked-down
container does not have. To get them on a Docker host, also run an agent there
(`./scripts/install.sh --agent`): the agent reads that machine natively and the hub shows it as one
more host. Agents always run natively. Without `compose.host.yaml` the hub describes its own container.

## How it works

```mermaid
flowchart LR
  B[Browser] -- HTTPS session --> H[PiDeck hub]
  H --> P[(PostgreSQL)]
  H -- token, read-only GETs --> A[Agents]
  H -- DNS-pinned HTTPS --> N[ntfy / webhook / Kuma]
```

Only the hub has a login and a database. Agents answer a fixed list of read-only requests. Details: [ARCHITECTURE.md](docs/ARCHITECTURE.md) · [API.md](docs/API.md).

## Security

Strict CSP, same-origin checks, rate limits, and an egress guard that blocks private and cloud-metadata targets. The image `0xwulf/pideck` (amd64 + arm64) runs as non-root with a read-only filesystem and is pushed only after a Trivy scan passes. Every release ships `SHA256SUMS`, a CycloneDX SBOM and GitHub attestations:

```bash
gh attestation verify pideck-v4.2.1.tar.gz --repo hexawulf/PiDeck
```

Report a vulnerability: [SECURITY.md](SECURITY.md) · Audits: [docs/security/](docs/security/)

## Develop

`npm ci && npm run dev`, then `npm run check && npm run lint && npm test` (Playwright: `PIDECK_TEST_PG_URL=postgres://… npm run test:e2e`, with a scratch PostgreSQL). See [CONTRIBUTING.md](CONTRIBUTING.md).

---

<div align="center">

Built by Erling Wulf Weinreich (0xWulf) · <code>dev@0xwulf.dev</code> · [MIT License](LICENSE)

</div>
