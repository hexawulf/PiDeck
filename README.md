# PiDeck — Multi-Host Linux & Raspberry Pi Fleet Dashboard

A lightweight, full-stack control hub for monitoring and managing Linux servers, Raspberry Pi nodes, cloud VPSes (over WireGuard), and Synology NAS devices from one dashboard. Built with React 19, Express 5, TypeScript, and PostgreSQL, PiDeck pairs a single hub with small, DB-free read-only agents.

**Current version: 3.0.1** (security update: `websocket-driver`/`ws` pins) — 3.0.0 brought the — public landing page for signed-out visitors, Google Firebase Authentication (Sign in with Google) with strict server-side email allowlisting & offline break-glass fallback, multi-host (LAN machines and cloud VPSes over WireGuard) with remote logs (files, journald, Docker; secrets redacted on the agent), read-only systemd services with alerts, per-host history and alerts, an "All hosts" overview and Synology DSM support, through small read-only agents, plus the one-command installer with schema migrations. See the [Changelog](./CHANGELOG.md) and the [2.0 plan](./docs/plans/2.0-gui.md).

### Public Landing Page

![PiDeck public landing page (light theme)](./docs/screenshots/landing.png)

### Live Dashboard

![PiDeck dashboard (light theme)](./docs/screenshots/dashboard.png)

## 🏗️ Architecture

PiDeck runs in two modes from a single TypeScript codebase: a **Hub** that serves the UI, persists 60-second history and alerts in PostgreSQL, and proxies requests to remote nodes, and a **Read-Only Agent** (`PIDECK_MODE=agent`) with no database, an exact `GET`-only route allowlist, and SHA-256 `timingSafeEqual` Bearer auth.

```mermaid
flowchart LR
    Browser["Browser (React 19 SPA)"] -->|HTTPS| Proxy["Reverse Proxy (Nginx / Caddy)"]
    Proxy --> Hub["PiDeck Hub (Express 5 · 127.0.0.1:5006)"]

    Hub --> PG[("PostgreSQL 18 (Sessions · History · Alerts)")]
    Hub -.->|Optional Sign-In| Firebase["Firebase Auth (Email Allowlist)"]
    Hub --> Local["Hub Host (Metrics · Docker · PM2 · Cron · Logs)"]

    Hub -->|"Bearer Token (GET-only)"| LAN["LAN Linux Nodes (Read-Only Agent)"]
    Hub -->|"WireGuard + Bearer"| VPS["Cloud VPSes (Read-Only Agent)"]
    Hub -->|"Bearer Token (GET-only)"| NAS["Synology DSM (Read-Only Agent)"]
```

## ✨ What's new in 2.0

- **Public landing page** (2.13): signed-out visitors on `/` see what PiDeck does and a Sign in button instead of a bare login form; signed-in users go straight to the dashboard
- **Google Firebase Authentication** (2.9): 1-click Sign in with Google with enterprise MFA / Passkeys, strictly restricted to confirmed Google accounts on the server allowlist (`FIREBASE_ALLOWED_EMAILS`). Retains local admin password login as an offline / WAN-down break-glass fallback. See [Firebase Google Auth plan](./docs/plans/firebase-google-auth.md)
- **Services (systemd) on every host** (2.8): what actually runs each machine, on every host (`PIDECK_SERVICES`), with alerts when down and deep links to journal logs. See [Services plan](./docs/plans/services-2.8.0.md)
- **Remote logs and Synology DSM** (2.6): read other machines' logs in the Logs tab (files, journald units, every Docker container), opt-in per agent and redacted before they leave the host; a DS920+ runs as an agent with Docker logs, CPU temperature and `/volume1` usage. See [Remote logs](./docs/INSTALL.md) and "Synology DSM" in the install guide
- **All hosts overview, per-host history and alerts** (2.5): `/hosts` shows one tile per machine; every machine gets 24 h history charts and temperature/offline alerts, recorded by the hub each minute. Updates apply database migrations automatically (`install.sh --update` takes a `pg_dump` first)
- **Multi-host** (2.4): switch between machines in the header; other machines run a small read-only agent (`install.sh --agent`) that only the hub can reach. See [Add another machine](./docs/INSTALL.md#add-another-machine-agent)
- **One-command install** (2.3): `./scripts/install.sh --dry-run`, then `./scripts/install.sh`
- **Customisable dashboard** (2.1): drag, resize, hide and reorder widgets in Edit mode (keyboard-accessible); layout is saved per browser
- **Density and refresh controls** (2.1): Comfortable / Compact, Live / Relaxed / Slow refresh, and Pause/Resume in the header
- **Portable preferences** (2.1): export, import and reset dashboard settings under Settings
- **Command palette** (2.2): Ctrl/⌘+K to jump anywhere, toggle settings, open logs or run actions
- **Keyboard shortcuts** (2.2): press `?` for the list
- **Log pins** (2.2): pin logs with their filters for one-click access
- **Safer actions** (2.2): Update System and Reset all ask for confirmation
- **Deep-linkable tabs**: `/dashboard`, `/logs`, `/apps`, `/cron` and `/settings` are real URLs; the back button works
- **Resilient widgets**: every card validates its data and has its own error boundary, so one failing endpoint never blanks the dashboard
- **Leaner polling**: each tab only fetches its own data
- **Better charts**: 15m / 1h / 6h / 24h ranges, clean axes, gaps where no data was recorded, correct time zones
- **Light, dark and system themes** built on accessible (WCAG AA) theme tokens
- **Thermal Sensors and Power Status** widgets backed by real endpoints

## 🚀 Features

### System Monitoring
- **Real-time Metrics**: CPU, memory, temperature and network, with history charts
- **Multi-host**: read-only agents on other machines; the hub records their history every minute, raises
  per-host alerts (temperature, offline) and shows them all on the **All hosts** page (`/hosts`)
- **System Information**: Hostname, OS details, kernel version, uptime, top processes
- **Hardware Health**: Thermal sensors, power status, NVMe health, disk and swap usage
- **Network Status**: IP configuration, listening ports and firewall status

### Service Management
- **Docker Containers**: View, start, stop, and restart containers
- **PM2 Processes**: Monitor and manage Node.js applications
- **System Services**: Control various system processes

### Log Management
- **Log Viewer**: Browse project logs (`PIDECK_LOGS_DIR`, default `~/logs`), pm2 and nginx logs, plus any files listed in `PIDECK_HOST_LOGS`
- **Log Pins & Saved Filters**: Pin logs with their filters; deep links like `/logs?log=…&grep=…`
- **Real-time Updates**: Auto-refresh log content every 5 seconds
- **Log Download**: Export log files for offline analysis

### Task Scheduling
- **Cron Jobs**: View scheduled tasks and their status
- **Manual Execution**: Run cron jobs on-demand
- **Schedule Analysis**: Human-readable cron schedule interpretation

### User Interface
- **Light / Dark / System Theme**: Follows your OS by default, no flash on load
- **Responsive Design**: Works on desktop and mobile devices (down to 390px)
- **Real-time Updates**: Live data refresh without page reload (Live / Relaxed / Slow, or paused)
- **Customisable Layout**: Drag, resize, hide and reorder widgets; Comfortable / Compact density
- **Command Palette & Shortcuts**: Ctrl/⌘+K and single-key shortcuts (see below)
- **Routed Tabs**: Bookmark or share any tab; the header stays put when switching

## 🛠️ Tech Stack

### Backend
- **Node.js** with Express.js framework
- **TypeScript** for type safety
- **bcrypt** for password hashing
- **express-session** for session management
- **Shell integration** via `child_process`

### Frontend
- **React 19** with TypeScript
- **Vite** for fast development and building
- **TailwindCSS** for styling
- **Shadcn/ui** component library
- **TanStack Query** for server state management
- **zod** schemas validating every widget response
- **Recharts** for history charts
- **react-grid-layout** for the customisable dashboard (lazy-loaded)
- **Wouter** for client-side routing

### Database & Storage
- **PostgreSQL** with Drizzle ORM
- **Session-based authentication** (sessions stored in PostgreSQL)

### Testing
- **Vitest** for unit tests
- **Playwright** + axe for end-to-end, accessibility and API contract tests

## 🔧 Quick Start

### Install (Ubuntu / Debian, Raspberry Pi arm64 or amd64)

Needs Node.js 22 and a normal (non-root) user; the script offers PostgreSQL
and the optional tools via apt.

```bash
git clone https://github.com/hexawulf/PiDeck.git && cd PiDeck
./scripts/install.sh --dry-run   # shows every step, changes nothing
./scripts/install.sh             # installs; prints the URL and a one-time admin password
```

HTTPS via nginx/Caddy is the default; `--lan-http` allows plain HTTP on a
trusted LAN. Flags, sudoers, updates (`--update`), uninstall and
troubleshooting: **[docs/INSTALL.md](./docs/INSTALL.md)**.

### Development

```bash
npm ci
cp .env.example .env && nano .env   # DATABASE_URL, SESSION_SECRET
npm run db:migrate
npm run dev                         # http://localhost:5006, log in as admin / admin
```

### Try the synthetic demo

The read-only browser demo uses only bundled fixtures; it needs no database, login, agents, or backend server:

```bash
npm ci
npm run dev:client
```

Open `http://localhost:5173/demo`. The demo banner identifies all values as synthetic. This path makes no `/api` requests and cannot reach a configured fleet.

### Running tests
```bash
npm run check          # TypeScript
npm run lint           # ESLint (TS + React hooks)
npm test               # unit tests (Vitest)
npm run check:theme    # theme-token lint
npm run check:shell    # shellcheck (installer scripts & modules)
npm run test:install   # installer tests (no root needed)
npx playwright install chromium
npm run test:e2e       # E2E on a separate build at :5017 (set PIDECK_TEST_PG_URL for a scratch DB)
```

## 📖 Usage

### Initial Login
- Installed with `scripts/install.sh`: the admin password it printed once (never stored on disk; save it in your password manager)
- Installed by hand: `admin` (a banner reminds you to change it in **Settings**)
- Sessions last 24 hours

### Navigation
- **Dashboard** (`/dashboard`): System overview, history charts and quick actions
- **Logs** (`/logs`): View system and application logs
- **Apps** (`/apps`): Manage Docker containers and PM2 processes
- **Cron** (`/cron`): Monitor and execute scheduled tasks
- **Settings** (`/settings`): Change the admin password; dashboard density, refresh speed, widgets, export/import/reset of preferences

### Keyboard Shortcuts
| Keys | Action |
|---|---|
| Ctrl/⌘ + K | Command palette |
| `?` | Show all shortcuts |
| `t` | Toggle light / dark theme |
| `g` then `d` / `l` / `a` / `c` / `s` | Go to Dashboard / Logs / Apps / Cron / Settings |
| `e` | Edit layout / done (dashboard, wide screens) |
| `p` | Pause / resume auto-refresh |
| `r` | Refresh now |

Single-key shortcuts are ignored while typing or when a dialog is open.

### Security Features
- bcrypt password hashing
- Session-based authentication
- HTTPS-ready configuration
- Secure (HTTPS-only) session cookie in production; plain LAN HTTP only with `--lan-http`

## 🔐 Security Notes

- **Default Password**: It is crucial to change the default `admin` password immediately after the first login, especially in a production environment. This can be done via the user settings panel in the UI.
- **Environment Variables**: Sensitive configuration, such as the `DATABASE_URL` (for PostgreSQL connection) and `SESSION_SECRET` (for securing user sessions), must be managed using environment variables.
    - A `.env.example` file is provided as a template. Copy it to a `.env` file and populate it with your actual secrets.
    - The `.env` file is included in `.gitignore` and should never be committed to the repository.
- **Command Execution**: The application uses `child_process` to execute certain system commands for monitoring and management. This functionality has been reviewed to prevent command injection vulnerabilities (e.g., by validating inputs for PM2 process names and ensuring only predefined cron jobs can be executed).
- **Network Access**: By default, the application server binds to `0.0.0.0`, making it accessible on your local network. Configure firewall rules (e.g., `ufw`) to restrict access as needed, especially if the device is connected to a public network.
- **HTTPS**: For production deployments, always use a reverse proxy like NGINX or Caddy to enable HTTPS with valid SSL certificates. This encrypts traffic between clients and the server. See `deploy/nginx/pideck.conf.example` and [docs/INSTALL.md](./docs/INSTALL.md#https-recommended-or-plain-lan-http).
- **Session Security**: Sessions are configured to be HTTP-only (reducing XSS risk) and use `SameSite=Strict` cookies. Ensure your `SESSION_SECRET` is strong and unique. Sessions expire after 24 hours of inactivity.
- **Dependencies**: Review current advisories with `npm audit --omit=dev` and update dependencies to address known vulnerabilities. Audit results can change as new advisories are published.

## 🚀 Production Deployment

`./scripts/install.sh` sets up the database, `.env`, the build and a pm2 or
systemd service, and health-checks the result. See
[docs/INSTALL.md](./docs/INSTALL.md) for HTTPS with nginx
(`deploy/nginx/pideck.conf.example`) or Caddy.

## 🌐 Public Landing Page

**[Visit pideck.dev](https://pideck.dev)** for PiDeck's public landing page. It is not a live, interactive PiDeck hub.

## 📚 Documentation

- [Installation Guide](./docs/INSTALL.md) - One-command install, HTTPS, sudoers, update/uninstall, troubleshooting
- [API Documentation](./docs/API.md) - Backend API reference
- [Contributing Guide](./CONTRIBUTING.md) - How to contribute
- [Changelog](./CHANGELOG.md) - Version history

## 🤝 Contributing

We welcome contributions! Please see our [Contributing Guide](./CONTRIBUTING.md) for details.

### Development Setup
1. Fork the repository
2. Create a feature branch: `git checkout -b feature/amazing-feature`
3. Make your changes and test thoroughly
4. Commit your changes: `git commit -m 'Add amazing feature'`
5. Push to the branch: `git push origin feature/amazing-feature`
6. Open a Pull Request

### Areas for Contribution
- Additional system metrics and monitoring
- Enhanced log parsing and filtering
- Mobile responsiveness improvements
- Multi-user authentication system
- Plugin system for custom integrations

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](./LICENSE) file for details.

## 🙏 Acknowledgments

- Built with [Shadcn/ui](https://ui.shadcn.com/) for beautiful components
- Icons by [Lucide React](https://lucide.dev/)
- Inspired by server administration tools like Cockpit and Uptime Kuma

## 📞 Support

- 📧 **Email**: [dev@0xwulf.dev](mailto:dev@0xwulf.dev)
- 🐛 **Issues**: [GitHub Issues](https://github.com/hexawulf/PiDeck/issues)
- 💬 **Discussions**: [GitHub Discussions](https://github.com/hexawulf/PiDeck/discussions)

---

**Made with ❤️ for the Raspberry Pi community by 0xWulf**
