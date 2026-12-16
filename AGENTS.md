# AGENTS.md — Authoritative Architecture & Engineering Guardrails

> **Target Audience:** All AI Coding Agents (Antigravity, Claude Code, Cursor, Copilot) and Human Engineers.  
> **Repository:** `NUT-04 Checkout Tool` (NutriScore Kenya Digital Health Platform)  
> **Status:** Binding Mandate — Zero Exceptions Permitted.

---

## 1. Prime Invariants & Inviolable Rules

Every AI agent and human engineer modifying this repository MUST obey these 6 prime rules without exception:

### Rule 1: Strict Host Isolation (Rule R4)

- **NEVER** run `node`, `npm`, `npx`, `python`, `psql`, or `opa` directly on the host machine.
- The host machine runs **only** `git` and `docker`.
- All executions (building, linting, testing, typechecking, OPA policy checks, database migrations) must run inside Docker:
  - **Windows (PowerShell):** `.\bin\nut.ps1 <verb>` (e.g., `.\bin\nut.ps1 opa test policy/ -v`) or `docker compose exec toolchain ...`
  - **POSIX (Linux/macOS):** `./bin/nut <verb>` or `docker compose exec toolchain ...`
- _Single Host Exception:_ Loading the unpacked extension in Chrome Developer Mode (`chrome://extensions` → `./dist/extension`).
- _See:_ [Docker and build procedure](docs/chrome-extension/DEVELOPMENT.md).

### Rule 2: Zero Hardcoded Patient PII or Clinic Identifiers (Rule R5 & Stage B)

- **NEVER** insert real or fake patient reference codes (e.g., `PAT-XXXX`, `pat-anon-XXXX`), clinician IDs (`usr-dr-XXXX`), real phone numbers (`2547XXXXXXXX`), hospital email domains (`@knh.or.ke`, `@akuh.ac.ke`), or real Kenyan hospital names (`Kenyatta National Hospital`, `Aga Khan University Hospital`, slug `knh-cardio`) anywhere in code, comments, or UI defaults.
- Always initialize arrays with empty literals (`[]`) and render neutral empty/loading states.
- For test fixtures, use synthetic identifiers (e.g., `patient-test-01`, domain `@example.test`).
- _Enforced by:_ `node scripts/check-no-hardcoded-data.mjs` (pre-build) and `node scripts/check-no-fixtures-in-dist.mjs` (post-build).
- _See:_ [Data boundaries and evidence](docs/ARCHITECTURE.md).

### Rule 3: Zero Supabase Dependencies (ADR-001)

- Supabase was completely decommissioned in favor of an open-source, self-hosted Docker stack:
  - Database: `postgres:16-bookworm` with plain SQL migrations via `dbmate`.
  - Identity: Keycloak 26.2.5 (Quarkus) on `/auth/*` (realm `nutriscore`, OIDC + PKCE).
  - REST API: PostgREST 12.2.3 on `/api/*` enforcing Row Level Security.
  - Gateway: Caddy 2.9.1 on `:8080` (HTTP) and `:8443` (internal TLS).
- **NEVER** re-introduce `@supabase/*` packages, `supabase/` folders, or `VITE_SUPABASE_*` environment variables.
- _See:_ [Service boundaries](docs/ARCHITECTURE.md).

### Rule 4: Dietary Profile Token (DPT) Privacy & Fail-Closed Safety (ADR-010)

- **NEVER** put medical diagnoses or condition strings (e.g., "diabetes", "hypertension", "renal") in tokens or extension messages.
- Tokens must contain ONLY dimensionless numerical thresholds from `ALLOWLISTED_KEYS` (e.g., `sodium_mg_per_100g_max`).
- **Fail-Closed on Swaps:** Never recommend a swap candidate product unless its nutritional fields are verified (`review_state >= ESTIMATED`).
- **Conservative Banding:** Never round upper nutritional limits upward (a 500mg ceiling must never become 600mg).
- _See:_ [Device and consent flow](docs/ARCHITECTURE.md).

### Rule 5: Immutable WORM Audit Ledger & RLS (ADR-008 & ADR-012)

- All multi-tenant tables in `iam`, `clinical`, `exchange`, and `commercial` MUST enforce Row Level Security (`FORCE ROW LEVEL SECURITY`) checking `app_private.claims()->>'tenant_id'`.
- All application roles must be created with `NOLOGIN NOBYPASSRLS`.
- **NEVER** execute `UPDATE`, `DELETE`, or `TRUNCATE` against `audit.ledger` or `clinical.clinical_records`. All audit events are append-only with SHA-256 hash chaining.
- _See:_ [Authority and audit](docs/ARCHITECTURE.md).

### Rule 6: 90-Day (3-Month) Device Storage Ceiling (ADR-005)

- IndexedDB shopping ledger entries older than 90 days are purged daily by the `ledger-retention` alarm.
- UI timeline models strictly limit query ranges to: `today`, `week`, `month`, and `3months`. Multi-year queries (`year`, `all`) are banned.
- _See:_ [Retention and incident review](docs/compliance/dpia/DPIA-draft.md).

---

## 2. Fast Architecture & File Routing Reference

When you are asked to touch a part of the codebase, consult these authoritative documents first:

| Area of Codebase              | Target Directories                                     | Required Reading Before Editing                                                                            |
| ----------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| **Chrome Extension Engine**   | `src/extension/`                                       | [Shared architecture](docs/ARCHITECTURE.md), [Chrome development](docs/chrome-extension/DEVELOPMENT.md)    |
| **Retailer Adapters**         | `src/extension/adapters/`                              | [Shared architecture](docs/ARCHITECTURE.md), [Chrome development](docs/chrome-extension/DEVELOPMENT.md)    |
| **Shopper UI & Primitives**   | `src/ui/src/app/`                                      | [Shared architecture](docs/ARCHITECTURE.md), [Chrome development](docs/chrome-extension/DEVELOPMENT.md)    |
| **Clinic Admin Dashboard**    | `src/ui/src/cad/`                                      | [Shared architecture](docs/ARCHITECTURE.md), [Acceptance criteria](docs/ROADMAP.md)                        |
| **Shared Contracts & Crypto** | `src/shared/`                                          | [Shared architecture](docs/ARCHITECTURE.md), [Acceptance criteria](docs/ROADMAP.md)                        |
| **Database & Migrations**     | `db/migrations/`, `db/seeds/`                          | [Shared architecture](docs/ARCHITECTURE.md), [Environment runbook](docs/operations/environment-runbook.md) |
| **API Microservice**          | `services/api/`                                        | [Shared architecture](docs/ARCHITECTURE.md), [Acceptance criteria](docs/ROADMAP.md)                        |
| **Gateway & Routing**         | `infra/caddy/`                                         | [Shared architecture](docs/ARCHITECTURE.md), [Environment runbook](docs/operations/environment-runbook.md) |
| **Identity, RBAC & Policy**   | `config/rbac/`, `policy/`, `infra/keycloak-realm.json` | [Shared architecture](docs/ARCHITECTURE.md), [Acceptance criteria](docs/ROADMAP.md)                        |
| **CI, Toolchain & Docker**    | `docker/`, `compose.yaml`, `bin/`                      | [Shared architecture](docs/ARCHITECTURE.md), [Environment runbook](docs/operations/environment-runbook.md) |

---

## 3. Mandatory Pre-Flight Verification Sequence

Before you claim any task is complete or push a commit, you MUST execute the containerized CI quality check:

```powershell
# Windows PowerShell
.\bin\nut.ps1 ci

# POSIX / Bash
./bin/nut ci
```

### The Automated Quality Gates That Must Exit Code 0:

1. `node scripts/check-no-secrets-tracked.mjs` — Zero staged secrets.
2. `node scripts/check-no-hardcoded-data.mjs` — Zero hardcoded patient/clinic data.
3. `npm run check:tokens` — Three-tier design tokens check passes.
4. `npm run check:manifest` — Manifest globals order intact.
5. `npm run check:manifest-permissions` — Manifest MV3 permissions & hosts match signed lock (`compliance/manifest-permissions.lock.json`).
6. `npm run check:residency` — Kenyan data residency egress verified (Zones 1–3).
7. `npm run check:cad-security` — CAD security verification passed.
8. `npm run check:fallbacks` — Zero silent fallbacks or fail-open defaults on data paths.
9. `npm run check:rbac` — Zero drift from SSOT `config/rbac/registry.json` (`18` human + `11` `svc:*` roles, `18` SoD pairs, Keycloak realm).
10. `npm run check:routes` — 100% route PEP coverage (`0` unguarded routes).
11. `npm run check:rls` — `FORCE ROW LEVEL SECURITY` and `NOLOGIN NOBYPASSRLS` zone DB roles intact.
12. `npm run check:census` — Zero retired legacy role slugs (`super_admin`, `tenant_admin`, etc.) in runtime/config surfaces.
13. `npm run check:opa` — Pinned OPA `1.4.2` syntax check and all `policy/` Rego tests pass.
14. `npm run check:syntax` — Extension & backend syntax checks pass.
15. `npm run format:check` — Prettier code formatting verified.
16. `npm run lint` — ESLint passes with 0 errors.
17. `npm run typecheck` — TypeScript passes with 0 errors.
18. `npm run build` — Clean Vite, DB, and extension compilation.
19. `npm run test` — Full Vitest regression suite passes 100%.
20. `npm run check:utilities`, `scripts/check-contrast.mjs --enforce`, `scripts/check-no-fixtures-in-dist.mjs`, `scripts/check-dist.mjs`, `npm run check:budget`, `npm run check:truncation` — UI contrast, clean `dist/`, bundle budgets (Popup <= 40KB, Sidepanel <= 60KB, Dashboard <= 70KB, CAD <= 110KB), and truncation safety pass.
