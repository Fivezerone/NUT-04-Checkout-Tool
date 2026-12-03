# Dockerfile — root build definition for NUT-04 extension packaging
# Pinned Node 22 LTS (Debian Bookworm slim)
FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS base

RUN apt-get update -qq \
  && apt-get install -y --no-install-recommends \
     git \
     curl \
     ca-certificates \
     zip \
     unzip \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --gid 1001 appgroup \
  && useradd --uid 1001 --gid 1001 --shell /bin/bash --create-home appuser

RUN mkdir -p /app && chown -R appuser:appgroup /app

WORKDIR /app

FROM base AS builder
ARG VITE_API_URL=https://api.nutriscore.co.ke/api
ARG VITE_OIDC_ISSUER=https://auth.nutriscore.co.ke/realms/nutriscore
ENV VITE_API_URL=${VITE_API_URL} \
    VITE_OIDC_ISSUER=${VITE_OIDC_ISSUER}

COPY --chown=appuser:appgroup package.json package-lock.json ./
RUN npm ci --ignore-scripts --prefer-offline && chown -R appuser:appgroup /app/node_modules

COPY --chown=appuser:appgroup . .
USER appuser
RUN npm run build

# Create deterministic zip of the unpacked extension
RUN cd dist/extension && zip -r -X -9 ../nutriscore-extension.zip . -x "*.zip"

# extension-artifact target (spec §2 item 2)
FROM scratch AS extension-artifact
COPY --from=builder /app/dist/extension/ /
