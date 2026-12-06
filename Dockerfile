# syntax=docker/dockerfile:1
# PiDeck — multi-arch production image (linux/amd64, linux/arm64).
#
# Stage 1 (`build`) runs on $BUILDPLATFORM: Vite client + esbuild server bundle.
# Stage 2 (`deps`) installs target-arch production node_modules (incl. bcrypt).
# Stage 3 (`runtime`) is a hardened Debian Bookworm slim runtime (UID 10001,
# tini, no npm/corepack/yarn, read-only rootfs ready).

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

# --- Stage 1: build client + server bundles on $BUILDPLATFORM -----------------
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build

ARG SOURCE_DATE_EPOCH=
ENV SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH}

WORKDIR /app

# Match the lockfile's npm 11.13.0 override resolution (same as CI).
RUN npm install -g --ignore-scripts npm@11.13.0

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts

COPY . .
RUN npm run build

# --- Stage 2: target-arch production dependencies -----------------------------
FROM ${NODE_IMAGE} AS deps

WORKDIR /app

RUN npm install -g --ignore-scripts npm@11.13.0

COPY package.json package-lock.json ./

# bcrypt 6 ships prebuilt N-API binaries for linux/amd64 and linux/arm64; verify
# the native addon loads cleanly on the target architecture.
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts \
    && node -e "require('bcrypt'); console.log('bcrypt native addon verified');" \
    && rm -rf /root/.npm /tmp/*

# --- Stage 3: minimal production runtime --------------------------------------
FROM ${NODE_IMAGE} AS runtime

ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=unknown
ARG APT_REFRESH=0

LABEL org.opencontainers.image.title="PiDeck" \
      org.opencontainers.image.description="Self-hosted multi-host Linux & Raspberry Pi fleet dashboard with read-only agents" \
      org.opencontainers.image.source="https://github.com/hexawulf/PiDeck" \
      org.opencontainers.image.url="https://pideck.dev" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}"

WORKDIR /app

# Security upgrades (cache-busted via APT_REFRESH) + tini, then strip bundled
# npm/corepack/yarn trees (major source of runtime image CVEs) and create UID 10001.
RUN echo "apt-refresh=${APT_REFRESH}" >/dev/null \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends tini ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
              /opt/yarn-v* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
    && groupadd -g 10001 pideck \
    && useradd -u 10001 -g 10001 -d /app -s /usr/sbin/nologin pideck \
    && chown -R 10001:10001 /app

COPY --from=deps --chown=10001:10001 /app/node_modules ./node_modules
COPY --from=build --chown=10001:10001 /app/dist ./dist
COPY --chown=10001:10001 package.json ./
COPY --chown=10001:10001 migrations ./migrations
COPY --chown=10001:10001 scripts/migrate.mjs scripts/migrate-core.mjs scripts/docker-bootstrap-admin.mjs ./scripts/
COPY --chown=10001:10001 docker/entrypoint.sh ./docker/entrypoint.sh

RUN chmod 0755 /app/docker/entrypoint.sh

ENV NODE_ENV=production \
    PORT=5006 \
    PIDECK_BIND=0.0.0.0 \
    HOME=/tmp \
    PIDECK_LOGS_DIR=/tmp/pideck-logs \
    PIDECK_CONTAINER=1 \
    PIDECK_DISABLE_SYSTEM_UPDATE=1

EXPOSE 5006

USER 10001:10001

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD ["node", "-e", "const port = process.env.PIDECK_MODE === 'agent' ? (process.env.PIDECK_AGENT_PORT || 5016) : (process.env.PORT || 5006); const url = process.env.PIDECK_MODE === 'agent' ? 'http://127.0.0.1:' + port + '/api/agent/info' : 'http://127.0.0.1:' + port + '/healthz'; fetch(url).then(r => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1));"]

ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker/entrypoint.sh"]
