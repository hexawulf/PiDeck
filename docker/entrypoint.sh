#!/usr/bin/env bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: PiDeck container entrypoint. In hub mode, applies pending SQL
#              migrations and creates a one-time random admin password on first
#              boot (printed once to stdout, never saved to disk). In agent mode
#              (PIDECK_MODE=agent), skips all database work and starts directly.
# Created:     2026-12-05
# Modified:    2026-12-05
set -euo pipefail

mkdir -p "${PIDECK_LOGS_DIR:-/tmp/pideck-logs}"

if [ "${PIDECK_MODE:-hub}" = "agent" ]; then
  echo "[pideck-entrypoint] Starting PiDeck agent on ${PIDECK_AGENT_BIND:-127.0.0.1}:${PIDECK_AGENT_PORT:-5016}..."
  exec node /app/dist/index.js
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[pideck-entrypoint] ERROR: DATABASE_URL is required in hub mode." >&2
  exit 1
fi

echo "[pideck-entrypoint] Applying database migrations..."
node /app/scripts/migrate.mjs

if [ -z "${APP_PASSWORD:-}" ] && [ -z "${APP_PASSWORD_FILE:-}" ]; then
  node /app/scripts/docker-bootstrap-admin.mjs
fi

echo "[pideck-entrypoint] Starting PiDeck hub on ${PIDECK_BIND:-0.0.0.0}:${PORT:-5006}..."
exec node /app/dist/index.js
