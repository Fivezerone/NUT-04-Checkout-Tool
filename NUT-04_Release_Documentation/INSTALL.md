# Installation and Deployment Guide

This guide details the complete deployment and local setup procedure for the **NutriScore Kenya Digital Health Platform (`NUT-04`)**.

In accordance with repository **Rule R4** and **ADR-002**, all builds, migrations, tests, and microservices run strictly inside Docker. Host execution of `node`, `npm`, `python`, or `psql` is prohibited.

---

## Contents

1. [System Topology & Port Mapping](#1-system-topology--port-mapping)
2. [Prerequisites & Host Environment](#2-prerequisites--host-environment)
3. [Configuration & Environment Variables](#3-configuration--environment-variables)
4. [Containerized Deployment Sequence](#4-containerized-deployment-sequence)
5. [Database Migrations (`dbmate`)](#5-database-migrations-dbmate)
6. [Keycloak OIDC Realm Verification](#6-keycloak-oidc-realm-verification)
7. [Building & Loading the Chrome Extension](#7-building--loading-the-chrome-extension)
8. [Building & Testing the Android Application](#8-building--testing-the-android-application)
9. [Automated Verification & Quality Gates](#9-automated-verification--quality-gates)
10. [Troubleshooting & Common Failure Modes](#10-troubleshooting--common-failure-modes)

---

## 1. System Topology & Port Mapping

The production stack runs as isolated containers defined in `compose.yaml`:

| Container Service | Image / Base | Internal Port | Host Exposure | Responsibilities |
| :--- | :--- | :--- | :--- | :--- |
| **`gateway`** | `caddy:2.9.1-alpine` | `:8080`, `:8443` | `http://localhost:8080`, `https://localhost:8443` | Ingress reverse proxy, TLS termination, routing `/api`, `/v1`, `/auth`, `/cad`. |
| **`db`** | `postgres:16-bookworm` | `:5432` | `localhost:5432` | Multi-tenant relational storage, RLS enforcement, audit ledger. |
| **`keycloak`** | `quay.io/keycloak/keycloak:26.2.5` | `:8080` | Via Gateway (`/auth/*`) | Identity provider, realm `nutriscore`, OIDC + PKCE token issuance. |
| **`postgrest`** | `postgrest/postgrest:v12.2.3` | `:3000` | Via Gateway (`/api/*`) | Automatic REST API over PostgreSQL schema with JWT claims propagation. |
| **`api`** | Custom Node.js 22 | `:4000` | Via Gateway (`/v1/*`) | Telemetry batch ingestion, consent register, BFF session store, SSE hub. |
| **`cad`** | `nginx:1.27-alpine` | `:8080` | Via Gateway (`/cad/*`) | Static distribution of Clinic Admin Dashboard SPA. |
| **`toolchain`** | Custom Node 22 + JDK 17 | N/A | Interactive CLI | Containerized execution environment for building, linting, and testing. |

---

## 2. Prerequisites & Host Environment

### 2.1 Host Requirements
- **Operating System:** Windows 10/11 (with WSL2 backend), macOS (Sonoma/Sequoia), or Linux (Ubuntu 22.04 LTS+).
- **Container Engine:** Docker Desktop 4.30+ or Docker Engine 24.0+ with Docker Compose v2.20+.
- **Version Control:** Git 2.40+.
- **Browser:** Google Chrome 116+ (required for stable `sidePanel` API execution).
- **Android Dev (Optional):** Android Studio Jellyfish / Koala (for mobile APK installation).

> [!IMPORTANT]
> Do NOT install or run `node`, `npm`, `pnpm`, or `python` on the host machine. The Docker `toolchain` container includes all runtime dependencies.

---

## 3. Configuration & Environment Variables

Copy the baseline environment template from `.env.example`:

```bash
# Windows (PowerShell)
Copy-Item .env.example .env

# POSIX / Bash
cp .env.example .env
```

### 3.1 Key Environment Variables

| Variable | Default Value | Purpose |
| :--- | :--- | :--- |
| `POSTGRES_DB` | `nutriscore` | Main database name. |
| `POSTGRES_USER` | `postgres` | Superuser role for running dbmate migrations. |
| `POSTGRES_PASSWORD` | Set securely | Database administrative password. |
| `KEYCLOAK_ADMIN` | `admin` | Keycloak administrative account. |
| `KEYCLOAK_ADMIN_PASSWORD`| Set securely | Keycloak administrative password. |
| `PGRST_JWT_SECRET` | Set securely (>=32 chars) | Secret shared between Keycloak and PostgREST for claims verification. |
| `API_PORT` | `4000` | Internal listening port for Node.js API service. |

---

## 4. Containerized Deployment Sequence

Start the backend infrastructure using the orchestration wrapper:

```powershell
# Windows PowerShell
.\bin\nut.ps1 up

# POSIX / Bash
./bin/nut up
```

Verify that all containers are healthy:

```bash
docker compose ps
```

Expected output: `gateway`, `db`, `keycloak`, `postgrest`, `api`, and `cad` running with `healthy` or `running` state.

---

## 5. Database Migrations (`dbmate`)

Database schemas are strictly managed using plain SQL migrations via `dbmate` (`ADR-007`). Migrations execute inside the containerized toolchain:

```powershell
# Apply forward migrations (0001 through 0004)
.\bin\nut.ps1 dbmate up

# Inspect migration status
.\bin\nut.ps1 dbmate status
```

### Verified Migrations:
1. `0001_baseline.sql`: Establishes schemas (`app`, `iam`, `clinical`, `audit`), PostgREST roles, baseline tables, and RLS policies.
2. `0002_telemetry_and_consent.sql`: Adds telemetry idempotency indexes, bronze/shadow tables, and consent registers.
3. `0003_bff_session_and_audit.sql`: Adds session stores and SHA-256 hash-chained audit roots.
4. `0004_stream_events.sql`: Adds real-time SSE event queues and streaming cursors.

---

## 6. Keycloak OIDC Realm Verification

The Keycloak instance automatically imports the pre-configured realm on first boot from `infra/keycloak-realm.json`:

1. Access the Keycloak Admin Console: `http://localhost:8080/auth/admin/` (or via Caddy: `http://localhost:8080/admin/`).
2. Log in using `KEYCLOAK_ADMIN` and `KEYCLOAK_ADMIN_PASSWORD`.
3. Confirm that the `nutriscore` realm is active.
4. Verify the registered OIDC clients:
   - `nutriscore-cad`: Confidential client for the Clinic Admin Dashboard.
   - `nutriscore-extension`: Public client with PKCE for the Chrome extension.
   - `nutriscore-mobile`: Public client with PKCE for the Android app.

---

## 7. Building & Loading the Chrome Extension

### 7.1 Compile the Extension Distributable
Execute the containerized compilation pipeline:

```powershell
# Compiles tokens, database wrappers, UI views, and extension assets
.\bin\nut.ps1 build
```

The compiled extension artifact is generated in `./dist/extension`.

### 7.2 Load into Google Chrome
1. Open Google Chrome and enter `chrome://extensions` in the address bar.
2. Enable **Developer mode** using the toggle switch in the upper-right corner.
3. Click the **Load unpacked** button in the upper-left corner.
4. Select the directory: `<WORKSPACE_ROOT>/dist/extension`.
5. The extension icon will appear in the Chrome toolbar.

---

## 8. Building & Testing the Android Application

The standalone native Android application resides in `android/`.

### 8.1 Execute Module Unit Tests
Run the Gradle test suites inside the Docker toolchain:

```powershell
# Run all unit tests
docker compose exec toolchain ./gradlew -p android test

# Run isolated module unit tests
docker compose exec toolchain ./gradlew -p android :core:model:test
docker compose exec toolchain ./gradlew -p android :core:database:test
docker compose exec toolchain ./gradlew -p android :core:network:test
```

### 8.2 Assembling Debug & Release APKs
```powershell
# Assemble Debug APK
docker compose exec toolchain ./gradlew -p android :app:assembleDebug

# Assemble Release APK (R8 Full Mode Enabled)
docker compose exec toolchain ./gradlew -p android :app:assembleRelease
```

Compiled APKs are output to `android/app/build/outputs/apk/`.

---

## 9. Automated Verification & Quality Gates

Before declaring any release ready, run the mandatory 15-gate verification suite:

```powershell
.\bin\nut.ps1 ci
```

### The 15 Mandatory Gates:
1. `check-no-secrets-tracked.mjs`: Zero committed private keys or credentials.
2. `check-no-hardcoded-data.mjs`: Zero hardcoded patient PII or real Kenyan hospital names.
3. `check:manifest`: Extension manifest globals and permission integrity.
4. `check:cad-security`: Clinical dashboard RBAC and token validation.
5. `check:fallbacks`: Zero silent fail-open defaults on data paths.
6. `node --check src/extension/content.js`: JavaScript syntax validation.
7. `format:check`: Prettier code formatting verification.
8. `lint`: ESLint 10 verification with 0 errors.
9. `typecheck`: TypeScript `tsc --noEmit` validation with 0 errors.
10. `test`: Vitest regression suite passing 100% (1,223 tests).
11. `build`: Vite and extension asset compilation.
12. `check-no-fixtures-in-dist.mjs`: Zero test fixtures present in `./dist/`.
13. `check-dist.mjs`: Zero localhost endpoints baked into production bundles.
14. `check:budget`: Eager gzip bundles strictly within size budgets.
15. `check:truncation`: Safe wrapping on all numeric and clinical metrics.

---

## 10. Troubleshooting & Common Failure Modes

| Symptom | Probable Cause | Remediation Step |
| :--- | :--- | :--- |
| `docker: failed to connect to API` | Docker daemon is stopped | Start Docker Desktop or execute `sudo systemctl start docker` on Linux. |
| `dbmate up` connection refused | Postgres container still initializing | Wait 10 seconds for PostgreSQL healthcheck to pass, then re-run `.\bin\nut.ps1 dbmate up`. |
| Extension shows `LOCAL_DB_UNAVAILABLE` | IndexedDB initialization failed | Reload extension at `chrome://extensions` and clear browser cache. |
| CAD shows `403 Forbidden` on patient query | Missing active clinician role | Verify user has `clinician` role assigned in Keycloak realm console. |
| Grade badge clipped on retailer page | Retailer DOM CSS override | Ensure `src/extension/adapters/shared-ui.js` forces `position: relative` and `overflow: visible` on outer container. |
