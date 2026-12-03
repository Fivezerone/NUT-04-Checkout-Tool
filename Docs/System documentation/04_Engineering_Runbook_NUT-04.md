# NUT-04 — Nutri-Score Checkout Tool
## Engineering Runbook & Developer Operations Guide

> **Document Owner:** Lead Platform Engineer & SRE Team, NUT-04  
> **Status:** Approved — Authoritative Engineering Runbook (v2.0)  
> **Standards:** Diátaxis Operational Guide, Google SRE Workbook Standards  
> **Related Docs:** [System Architecture](./02_System_Architecture_NUT-04.md) · [Release Runbook](../../NUT-04_Release_Documentation/ROLLBACK_RUNBOOK.md) · [AGENTS.md](../../AGENTS.md)

---

## Document Control

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| **0.1** | 2026-06-15 | Kibet | Initial skeleton created. |
| **1.0** | 2026-08-08 | Engineering Team | Populated from initial prototype inspection. |
| **1.1** | 2026-08-10 | Engineering Team | Testing requirements reconciled against v2.2 spec; Preact/React conflict noted. |
| **2.0** | 2026-11-20 | Engineering Team | Full overhaul: Host Isolation (Rule R4 / ADR-002); Docker toolchain CLI (`.\bin\nut.ps1`); 15 automated CI quality gates; Vitest regression suite (1,223 tests passing); Android multi-module testing; incident management procedures. |

---

## 1. Prime Invariant: Strict Host Isolation (Rule R4)

To prevent environment divergence, dependency corruption, and host security leaks:
- **NEVER** run `node`, `npm`, `npx`, `python`, `psql`, or build tools directly on the host machine.
- All development, testing, building, and database migration tasks must execute inside the containerized Docker toolchain.

### Orchestration CLI Wrappers
The repository provides unified CLI wrappers that automatically mount workspaces into the Docker toolchain container:

```powershell
# Windows PowerShell
.\bin\nut.ps1 <verb> [arguments]

# POSIX / Linux / macOS
./bin/nut <verb> [arguments]
```

---

## 2. Local Development Environment Setup

### 2.1 Host Prerequisites
- Docker Engine 24.0+ (or Docker Desktop 4.30+ with WSL2 on Windows).
- Docker Compose v2.20+.
- Git 2.40+.
- Google Chrome 116+ (for loading unpacked extension).

### 2.2 First-Time Repository Initialization
1. Clone the repository and navigate to root:
   ```bash
   git clone https://github.com/Fivezerone/NUTRISCORE.git
   cd "NUT-04 Checkout Tool"
   ```
2. Initialize environment configuration:
   ```powershell
   Copy-Item .env.example .env
   ```
3. Spin up the backend microservices mesh:
   ```powershell
   .\bin\nut.ps1 up
   ```
4. Run database migrations:
   ```powershell
   .\bin\nut.ps1 dbmate up
   ```
5. Execute the automated verification suite:
   ```powershell
   .\bin\nut.ps1 ci
   ```
6. Build the Chrome extension:
   ```powershell
   .\bin\nut.ps1 build
   ```

---

## 3. Testing Framework & Quality Verification

The test suite consists of **1,223 tests across 66 test suites** running on Vitest 2.1, with 100% pass rate.

### 3.1 Running Automated Tests
```powershell
# Run the entire Vitest suite
.\bin\nut.ps1 test

# Run tests with active watch mode
.\bin\nut.ps1 test:watch

# Execute TypeScript typechecking (0 errors required)
.\bin\nut.ps1 typecheck

# Execute ESLint 10 verification (0 errors required)
.\bin\nut.ps1 lint
```

### 3.2 Timezone & Locale Determinism
Snapshot tests are pinned to UTC and `en-US` locale inside `src/ui/src/app/__tests__/setup.ts` to guarantee reproducible test execution regardless of host machine timezone.

### 3.3 The 15 Mandatory CI Quality Gates
The script `.\bin\nut.ps1 ci` executes all 15 gates sequentially:
1. `check-no-secrets-tracked.mjs`: Scans staged and committed files for private keys.
2. `check-no-hardcoded-data.mjs`: Enforces Rule R5 (Zero patient PII or real hospital names).
3. `check:manifest`: Verifies MV3 manifest syntax, globals, and permission boundaries.
4. `check:cad-security`: Verifies clinical RBAC roles and token parsing.
5. `check:fallbacks`: Flags any silent fallback or fail-open default on scoring paths.
6. `node --check src/extension/content.js`: Validates content script JavaScript syntax.
7. `format:check`: Validates Prettier code formatting.
8. `lint`: ESLint 10 execution (0 errors).
9. `typecheck`: TypeScript compiler verification (`tsc --noEmit`, 0 errors).
10. `test`: Vitest regression suite passing 100% (1,223 tests).
11. `build`: Compiles all Vite, DB, and extension assets.
12. `check-no-fixtures-in-dist.mjs`: Ensures test mock data is excluded from `./dist/`.
13. `check-dist.mjs`: Ensures no localhost or internal test URLs are baked into production bundles.
14. `check:budget`: Enforces gzip bundle size ceilings (Popup <= 40KB, Sidepanel <= 60KB, Dashboard <= 70KB, CAD <= 110KB).
15. `check:truncation`: Ensures safe CSS wrapping on all numeric and clinical metrics.

---

## 4. Android Mobile Application Operations

Android development is located in `android/` and builds using Gradle Kotlin DSL (`.kts`).

```powershell
# Execute all Android module unit tests inside toolchain
docker compose exec toolchain ./gradlew -p android test

# Execute isolated core model unit tests
docker compose exec toolchain ./gradlew -p android :core:model:test

# Execute database Room entity mapping tests
docker compose exec toolchain ./gradlew -p android :core:database:test

# Assemble Release APK (R8 Full Mode enabled)
docker compose exec toolchain ./gradlew -p android :app:assembleRelease
```

---

## 5. Incident Management & Troubleshooting Matrix

| Symptom | Probable Cause | Actionable Remediation Procedure | Severity |
| :--- | :--- | :--- | :--- |
| Injected grade badges not rendering on retailer page | Retailer DOM alteration broke CSS card selector | Inspect retailer DOM. Update `specs/<retailer>.json` with new card wrapper selectors. Rebuild via `.\bin\nut.ps1 build`. | Sev-2 |
| Badge clipped or misaligned off-screen | Retailer wrapper container enforcing `overflow: hidden` | Ensure `src/extension/adapters/shared-ui.js` injects `overflow: visible` and `position: relative` directly on host container. | Sev-3 |
| Extension displays `LOCAL_DB_UNAVAILABLE` | Client IndexedDB schema upgrade contention | Reload extension at `chrome://extensions`. Clear browser storage for the extension ID. | Sev-2 |
| PostgREST returns `401 Unauthorized` | JWT expired or `PGRST_JWT_SECRET` mismatch | Refresh session token via Keycloak. Verify `PGRST_JWT_SECRET` matches Keycloak signing secret in `.env`. | Sev-1 |
| Audit ledger verification failure | Hash chain corrupted by unauthorized manual update | Run `.\bin\nut.ps1 verify:audit`. Identify tampered row ID from cryptographic hash mismatch. | Sev-1 |
| CI Typecheck fails on new component | Untyped imports or `any` usage | Run `.\bin\nut.ps1 typecheck`. Replace loose types with typed models from `src/shared/`. | Sev-3 |
