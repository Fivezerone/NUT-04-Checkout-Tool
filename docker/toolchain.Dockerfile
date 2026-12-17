# docker/toolchain.Dockerfile
# NUT-04 Checkout Tool — multi-stage toolchain image
# Node 22 LTS (Debian Bookworm slim), pinned by tag and digest.
# Never use `latest`; update the digest when upgrading Node.
#
# Stages:
#   base   — OS + non-root user + npm globals
#   deps   — npm ci with BuildKit cache mount
#   dev    — dev server, watchers, CLI tools
#   e2e    — Chromium and the Playwright runner
#   ci     — lint, typecheck, unit and integration tests, build, audit

# ---------------------------------------------------------------------------
# base
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS base

LABEL maintainer="NUT-04 Engineering"

# Install OS-level tools needed by scripts and audit tools
RUN apt-get update -qq \
  && apt-get install -y --no-install-recommends \
     git \
     curl \
     ca-certificates \
     zip \
     unzip \
     jq \
  && rm -rf /var/lib/apt/lists/*

# Install gitleaks for secret scanning (§4.3 / R5)
ARG GITLEAKS_VERSION=8.21.2
RUN curl -sSfL \
    "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" \
    | tar -xz -C /usr/local/bin gitleaks \
  && gitleaks version

# Install pinned OPA 1.4.2 binary for Rego policy checks and tests (Rule R4)
COPY --from=openpolicyagent/opa:1.4.2@sha256:35a093d9ae828373cf88f68ecaa8189ab26287468074a3b78f0601d9c8b7a4f5 /opa /usr/local/bin/opa
RUN opa version

# Non-root user (R4 — no root in containers)
RUN groupadd --gid 1001 appgroup \
  && useradd --uid 1001 --gid 1001 --shell /bin/bash --create-home appuser

RUN git config --system --add safe.directory '*'

RUN mkdir -p /app && chown -R appuser:appgroup /app

WORKDIR /app

# ---------------------------------------------------------------------------
# deps — install node_modules with a BuildKit cache mount
# ---------------------------------------------------------------------------
FROM base AS deps

# Copy manifests only — changes here bust the layer, not source changes
COPY --chown=appuser:appgroup package.json package-lock.json ./

# BuildKit cache mount: persists the npm cache across builds
RUN --mount=type=cache,target=/home/appuser/.npm,uid=1001,gid=1001 \
    npm ci --ignore-scripts --prefer-offline

# ---------------------------------------------------------------------------
# dev — includes watchers, dev-only CLI tools, source bind-mounted at runtime
# ---------------------------------------------------------------------------
FROM deps AS dev

# Install dev-only global tools inside the image
RUN --mount=type=cache,target=/home/appuser/.npm,uid=1001,gid=1001 \
    npm install -g knip@5 depcheck@1 madge@8 jscpd@4 \
  && knip --version \
  && depcheck --version

# Playwright + Chromium for e2e / coverage (shared world-readable path for appuser)
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN mkdir -p /opt/ms-playwright \
  && npx --yes playwright install --with-deps chromium \
  && chmod -R a+rX /opt/ms-playwright

USER appuser

EXPOSE 5173 5174

CMD ["npm", "run", "dev"]

# ---------------------------------------------------------------------------
# Only the browser suite requires Chromium. Its source is copied for isolated runs.
# ---------------------------------------------------------------------------
FROM deps AS e2e
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN mkdir -p /opt/ms-playwright \
  && ./node_modules/.bin/playwright install --with-deps chromium \
  && chmod -R a+rX /opt/ms-playwright \
  && node -e "import('playwright').then(async ({ chromium }) => { const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] }); await b.close(); console.log('✓ Playwright Chromium launch verified.'); })"

COPY --chown=appuser:appgroup . .
USER appuser
CMD ["npx", "playwright", "test"]

# npm run ci uses the lockfile tools and the pinned OPA binary in base.
FROM deps AS ci
COPY --chown=appuser:appgroup . .

USER appuser

# Default CI entrypoint — overridden via `docker compose run --rm ci <cmd>`
CMD ["npm", "run", "ci"]

