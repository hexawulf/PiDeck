# 🍓 PiDeck

**One dashboard for every Raspberry Pi and Linux box you run.**

Live metrics, 90-day history, logs, Docker and pm2, cron, systemd services, and alerts to your phone.
A hub with a login and a database, plus small read-only agents on every other machine.

**[Try the live demo →](https://pideck.dev/demo)** (no login, synthetic data) ·
**[GitHub](https://github.com/hexawulf/PiDeck)** ·
**[Install guide](https://github.com/hexawulf/PiDeck/blob/main/docs/INSTALL.md)** ·
**[Changelog](https://github.com/hexawulf/PiDeck/blob/main/CHANGELOG.md)**

| Light | Dark |
|---|---|
| ![PiDeck dashboard, light theme: CPU, memory, temperature, disks and network widgets for one host](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/dashboard-light.png) | ![PiDeck dashboard, dark theme](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/dashboard-dark.png) |

## ⚠️ Docker image or native install?

**The Docker image shows less about its own machine than the native install.** The native
install ([installer from GitHub](https://github.com/hexawulf/PiDeck#install)) runs PiDeck as a
normal service under pm2 or systemd. The Docker image runs it in a locked-down container:
UID 10001, no capabilities, read-only filesystem, no Docker socket. With the read-only host
mounts from [`compose.host.yaml`](https://github.com/hexawulf/PiDeck/blob/main/compose.host.yaml)
(also shown under *Run the hub* below), this is what the hub shows about **the machine it runs on**:

| | Native (installer) | Docker + `compose.host.yaml` |
|---|---|---|
| CPU, memory, temperature, disk I/O, network traffic, top processes | ✅ | ✅ |
| Hostname, OS, IP addresses, listening ports, mounts | ✅ | ✅ |
| Disk usage | ✅ every filesystem | ✅ the root filesystem only |
| 90-day history, alerts, notifications, other machines via agents | ✅ | ✅ |
| Docker containers | ✅ | – no Docker socket ([opt-in proxy](https://github.com/hexawulf/PiDeck/blob/main/docs/INSTALL.md#requirements)) |
| pm2 apps, cron jobs, systemd services, host logs | ✅ | – |
| NVMe health, firewall | ✅ (`--sudoers`) | – |
| Pi power status | ✅ (Raspberry Pi, `vcgencmd`) | – |
| Reboot-required notice, system update | ✅ | – |

The rows marked – need root tools, the host's sockets or the host's own programs. A locked-down
container does not have them. Without `compose.host.yaml` the hub describes its own container.
To see everything:

- **Install natively:** clone [github.com/hexawulf/PiDeck](https://github.com/hexawulf/PiDeck)
  and run `./scripts/install.sh` ([install guide](https://github.com/hexawulf/PiDeck/blob/main/docs/INSTALL.md)), or
- **Keep the Docker hub and add a native agent** on the same machine (`./scripts/install.sh --agent`,
  see *Add your machines* below). The agent reads the host natively and the hub shows it as one
  more host. The agent is read-only, so it covers most rows, but not all of them: containers,
  pm2 apps, systemd services and the reboot-required notice work as installed; NVMe health
  and firewall need `--sudoers`; Pi power status needs `vcgencmd` on a Raspberry Pi; host logs
  need `PIDECK_AGENT_LOGS=on`
  ([remote logs](https://github.com/hexawulf/PiDeck/blob/main/docs/INSTALL.md#remote-logs-26)).
  Cron jobs and system update need the native install.

## Supported tags

| Tag | What it is |
|---|---|
| `4.2.0`, `4.2` | The current release. Pin this in production. |
| `latest` | Always the newest release. |

Every tag is a multi-arch image for **`linux/amd64`** and **`linux/arm64`** (Raspberry Pi 4/5 with a 64-bit OS).

## Try it in 1 minute

A hub, PostgreSQL 18 and three synthetic agents (`pi-media`, `vps-edge`, `nas`), all on your machine:

```sh
mkdir pideck-demo && cd pideck-demo
curl -fsSLO https://raw.githubusercontent.com/hexawulf/PiDeck/main/compose.demo.yaml
docker compose -f compose.demo.yaml pull
docker compose -f compose.demo.yaml up -d --no-build --wait
docker compose -f compose.demo.yaml logs hub | grep "Initial admin password"
```

Open `http://127.0.0.1:5006` and sign in with that password. Remove everything with
`docker compose -f compose.demo.yaml down -v`.

| Fleet, cards | Fleet, table |
|---|---|
| ![Fleet page, cards, with status, alerts and sparklines](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/fleet-cards-light.png) | ![Fleet page, dense table](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/fleet-table-light.png) |
| **Alerts** | **Logs** |
| ![Alerts page with quiet windows](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/alerts-light.png) | ![Virtualised log viewer with filters and search](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/logs-light.png) |
| **Apps** | **Command palette** |
| ![Docker and pm2 apps](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/apps-light.png) | ![Command palette, opened with Ctrl/Cmd K](https://raw.githubusercontent.com/hexawulf/PiDeck/main/docs/screenshots/4.0/palette-light.png) |

## What you get

- **Live dashboard:** CPU, memory, temperature, disks and network. Drag, resize or hide any widget.
- **Your whole fleet:** read-only agents report to one hub; the Fleet page shows status, alerts and sparklines.
- **90-day history:** 24 h of raw samples, then hourly rollups for the 7d, 30d and 90d charts.
- **Alerts:** temperature, disk, service and offline rules with quiet windows, sent to ntfy, a signed webhook or an Uptime Kuma push monitor. A 365-day history with filters and CSV export.
- **Fast logs:** files (packed `.gz` too), journald and Docker in a virtualised viewer with filters, follow mode and secret redaction. Search or download a whole file.
- **Audit log:** sign-ins, restarts, cron runs and changed settings, with who, when and from where. Export as CSV or NDJSON.
- **Apps and cron:** Docker, pm2, systemd services and readable cron schedules.

## Run the hub

Save this as `compose.yaml`:

```yaml
services:
  hub:
    image: 0xwulf/pideck:4.2.0
    environment:
      NODE_ENV: production
      PORT: "5006"
      PIDECK_BIND: "0.0.0.0"
      DATABASE_URL: postgres://pideck:${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}@postgres:5432/pideck
      SESSION_SECRET: ${SESSION_SECRET:?set SESSION_SECRET (32+ chars)}
      # TRUST_PROXY: "1"                   # default: one reverse proxy; with PIDECK_INSECURE_HTTP the default is none
      # PIDECK_INSECURE_HTTP: "1"          # plain-HTTP login on a trusted LAN only
      # PIDECK_HOSTS: pi5=http://192.0.2.10:5016,nas=http://192.0.2.20:5016
      # PIDECK_HOST_TOKEN_PI5: <token printed by the agent installer>
      # PIDECK_HOST_TOKEN_NAS: <token printed by the agent installer>
    ports:
      - "127.0.0.1:5006:5006"              # put a TLS reverse proxy in front
    read_only: true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=64m
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    mem_limit: 512m
    pids_limit: 128
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy

  postgres:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: pideck
      POSTGRES_DB: pideck
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql          # PostgreSQL 18+: mount the parent dir
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U pideck -d pideck"]
      interval: 5s
      retries: 10
    restart: unless-stopped

volumes:
  pgdata:
```

Then start it:

```sh
printf 'POSTGRES_PASSWORD=%s\nSESSION_SECRET=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" > .env
chmod 600 .env
docker compose up -d --wait
docker compose logs hub | grep "Initial admin password"
```

On first start the hub applies its database migrations and prints a one-time admin password
(never written to disk). `GET /healthz` answers `204` when it is up. Sign in, then change the
password under **Settings** and add an alert channel under **Settings → Alert Notifications**.

**The machine it runs on:** inside a container the hub sees the container. To show the host's
name, OS, CPU, memory, temperature, root disk, addresses, ports and network, add these read-only
mounts (no extra privileges):

```yaml
    environment:
      PIDECK_PROC_ROOT: /host/proc
      PIDECK_SYS_ROOT: /host/sys
      PIDECK_HOST_ETC: /host/etc
    volumes:
      - /proc:/host/proc:ro
      - /sys:/host/sys:ro
      - /etc/hostname:/host/etc/hostname:ro
      - /etc/os-release:/host/etc/os-release:ro
```

Docker, pm2, cron, systemd services, host logs, NVMe health, firewall, the reboot notice and system
updates stay unavailable in the container, and disk usage covers the root filesystem only (see
*Docker image or native install?* at the top). Run an agent on the host (below), or use the
[native install](https://github.com/hexawulf/PiDeck#install), to get all of them.

## Add your machines (agents)

Agents need no database and use about 90 MB of RAM. They read systemd, journald, pm2 and Docker
on the machine itself, so they run on the host, not in a container:

```sh
git clone https://github.com/hexawulf/PiDeck.git && cd PiDeck
./scripts/install.sh --agent --hub-ip <hub-ip>
```

The installer prints a token once. Put the agent in `PIDECK_HOSTS` and its token in
`PIDECK_HOST_TOKEN_<ID>` on the hub, then `docker compose up -d`. Details, WireGuard for cloud
servers and Synology NAS: [INSTALL.md](https://github.com/hexawulf/PiDeck/blob/main/docs/INSTALL.md).

## Security

- Runs as UID `10001` under `tini`, with a read-only root filesystem, `cap_drop: ALL` and
  `no-new-privileges`. No Docker socket mount.
- Strict CSP, same-origin checks, rate limits, and an egress guard that blocks private and
  cloud-metadata targets for webhooks, ntfy and Kuma.
- Each release is pushed only after a Trivy scan (CRITICAL/HIGH) of both architectures passes, with
  an SBOM, build provenance and a GitHub attestation. Check the image before you run it:

```sh
gh attestation verify oci://index.docker.io/0xwulf/pideck:4.2.0 --repo hexawulf/PiDeck
```

Report a vulnerability: [SECURITY.md](https://github.com/hexawulf/PiDeck/blob/main/SECURITY.md).

---

Built by Erling Wulf Weinreich (0xWulf) · `dev@0xwulf.dev` · MIT License ·
[github.com/hexawulf/PiDeck](https://github.com/hexawulf/PiDeck)
