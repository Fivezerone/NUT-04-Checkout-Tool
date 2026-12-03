# Contributing Guidelines

This document outlines the development workflow, coding standards, and binding architectural rules for the **NutriScore Kenya Digital Health Platform (`NUT-04`)**.

---

## Contents

1. [Binding Architectural Rules (Inviolable)](#1-binding-architectural-rules-inviolable)
2. [Development Environment & Host Isolation](#2-development-environment--host-isolation)
3. [Git Workflow & Branch Naming](#3-git-workflow--branch-naming)
4. [Commit Message Standards](#4-commit-message-standards)
5. [The 15 CI Quality Gates](#5-the-15-ci-quality-gates)
6. [Code Conventions & Formatting](#6-code-conventions--formatting)
7. [Testing Strategy](#7-testing-strategy)
8. [Database Migrations (`dbmate`)](#8-database-migrations-dbmate)
9. [Android Mobile Development](#9-android-mobile-development)
10. [Pull Request & Review Checklist](#10-pull-request--review-checklist)

---

## 1. Binding Architectural Rules (Inviolable)

Every contributor and AI agent modifying this repository must obey the six prime rules defined in [AGENTS.md](../AGENTS.md):

### Rule 1: Strict Host Isolation (Rule R4 / ADR-002)
- **NEVER** run `node`, `npm`, `npx`, `python`, `psql`, or build tools directly on the host machine.
- All building, linting, testing, and migration tasks must run inside Docker:
  - **Windows (PowerShell):** `.\bin\nut.ps1 <verb>`
  - **POSIX (Linux/macOS):** `./bin/nut <verb>`

### Rule 2: Zero Hardcoded Patient PII or Clinic Identifiers (Rule R5 / ADR-009)
- **NEVER** insert real or synthetic patient reference codes (`PAT-XXXX`), clinician IDs, real phone numbers (`2547XXXXXXXX`), hospital email domains (`@knh.or.ke`), or real Kenyan hospital names anywhere in code, comments, or UI defaults.
- Always initialize arrays with empty literals (`[]`) and render neutral empty/loading states. Test fixtures must use synthetic identifiers (`patient-test-01`, `@example.test`).

### Rule 3: Zero Supabase Dependencies (ADR-001)
- Supabase was completely decommissioned in favor of the self-hosted Docker stack: Postgres 16, Keycloak 26, PostgREST 12, Caddy 2, and Node.js API service.
- **NEVER** re-introduce `@supabase/*` dependencies or `VITE_SUPABASE_*` environment variables.

### Rule 4: Dietary Profile Token (DPT) Privacy & Fail-Closed Safety (ADR-010)
- **NEVER** put medical diagnoses or condition strings (`"diabetes"`, `"hypertension"`, `"renal"`) into network tokens.
- Tokens must contain only allowlisted numeric thresholds from `ALLOWLISTED_KEYS` (`src/shared/dpt.ts`).
- Candidate product swaps must enforce fail-closed verification: reject products without verified nutritional data (`review_state >= VERIFIED`).

### Rule 5: Immutable WORM Audit Ledger & RLS (ADR-008 & ADR-012)
- All multi-tenant tables must enforce Row Level Security (`FORCE ROW LEVEL SECURITY`) checking `app_private.claims()->>'tenant_id'`.
- All audit events are append-only with SHA-256 hash chaining. Never execute `UPDATE`, `DELETE`, or `TRUNCATE` against `audit.audit_entry`.

### Rule 6: 90-Day (3-Month) Device Storage Ceiling (ADR-005)
- Client-side shopping history older than 90 days must be purged daily.
- UI timeline models strictly limit historical queries to: `today`, `week`, `month`, and `3months`. Multi-year queries (`year`, `all`) are banned.

---

## 2. Development Environment & Host Isolation

Developers need only **Git** and **Docker Engine** (or Docker Desktop) installed on the host machine:

```powershell
# Windows PowerShell
.\bin\nut.ps1 up         # Starts local Postgres, Keycloak, PostgREST, Caddy stack
.\bin\nut.ps1 build      # Compiles all packages inside Docker toolchain
.\bin\nut.ps1 test       # Runs the Vitest test suite
```

```bash
# POSIX / Bash
./bin/nut up
./bin/nut build
./bin/nut test
```

---

## 3. Git Workflow & Branch Naming

The repository follows a trunk-based development workflow:
1. Create a focused feature or fix branch from `main`.
2. Keep branches small and short-lived.
3. Verify all 15 quality gates locally before opening a pull request.
4. Merge using **Squash and Merge**.

### Branch Naming Convention
Pattern: `type/short-kebab-description`

| Prefix | Usage | Example |
| :--- | :--- | :--- |
| `feat/` | New user-facing feature or enhancement | `feat/android-camerax-scanner` |
| `fix/` | Defect or bug fix | `fix/carrefour-badge-overflow` |
| `docs/` | Documentation additions or updates | `docs/release-runbook-overhaul` |
| `refactor/` | Code refactoring without behavior change | `refactor/dpt-step-banding` |
| `test/` | Adding or updating tests | `test/vitest-primitive-assertions` |
| `chore/` | Build scripts, dependencies, toolchain | `chore/upgrade-keycloak-26` |

---

## 4. Commit Message Standards

Commit messages must follow the [Conventional Commits](https://www.conventionalcommits.org/) specification:

```text
type(scope): concise summary in imperative present tense

Optional detailed description of the change, wrapping at 72 characters.
Explain the technical motivation and link relevant ADRs or issue IDs.

Refs: #123, ADR-010
```

---

## 5. The 15 CI Quality Gates

Before any commit or pull request is merged, it must pass the containerized quality gate script:

```powershell
# Windows PowerShell
.\bin\nut.ps1 ci

# POSIX / Bash
./bin/nut ci
```

### The 15 Gates That Must Exit with Code 0:
1. `check-no-secrets-tracked.mjs` — Zero committed private keys, JWT secrets, or cloud tokens.
2. `check-no-hardcoded-data.mjs` — Zero patient PII, real clinician names, or hospital domains.
3. `check:manifest` — Chrome Manifest V3 global declarations and permissions intact.
4. `check:cad-security` — CAD security verification and role enforcement passed.
5. `check:fallbacks` — Zero silent fail-open defaults on clinical and scoring paths.
6. `node --check src/extension/content.js` — Content script JavaScript syntax verification.
7. `format:check` — Prettier formatting validation.
8. `lint` — ESLint 10 passes with 0 errors.
9. `typecheck` — TypeScript passes with 0 errors (`tsc --noEmit`).
10. `test` — Vitest regression suite passes 100% (1,223 tests).
11. `build` — Clean Vite, DB, and extension asset compilation.
12. `check-no-fixtures-in-dist.mjs` — Zero test fixtures or mock credentials in `./dist/`.
13. `check-dist.mjs` — Zero local endpoints (`localhost`, `127.0.0.1`) baked into `./dist/`.
14. `check:budget` — Eager gzip bundle payloads strictly within budget (Popup <= 40KB, Sidepanel <= 60KB, Dashboard <= 70KB, CAD <= 110KB).
15. `check:truncation` — Safe wrapping on all numeric and clinical metrics.

---

## 6. Code Conventions & Formatting

- **Formatting:** Prettier rules configured in `.prettierrc.json` (single quotes, no trailing commas where avoided, 100 character print width).
- **TypeScript:** Strict typechecking enabled (`noImplicitAny`, `strictNullChecks`). Avoid `any`; use typed domain models from `src/shared/`.
- **CSS & Tokens:** Never hardcode hex color literals in UI components. Use semantic CSS variables (`--sem-*`, `--ns-*`) generated by `scripts/build-tokens.mjs`.
- **DOM Injection:** Never use unsanitized `innerHTML` or `document.write`. Always use safe DOM element construction or sanitized Shadow DOM templates.

---

## 7. Testing Strategy

All new business logic and bug fixes must include corresponding tests:
- **Unit Tests:** Place in `__tests__/` adjacent to the module under test.
- **Pure Domain Logic:** Must have zero framework dependencies (e.g., `src/extension/engine/fsa-nps.js`, `src/shared/dpt.ts`).
- **Snapshot Tests:** Must use deterministic timestamps and locale mocking via `src/ui/src/app/__tests__/setup.ts`.

---

## 8. Database Migrations (`dbmate`)

- Database changes must be written as plain SQL migrations in `db/migrations/`.
- Every migration `YYYYMMDDHHMMSS_name.sql` must have a matching rollback script `YYYYMMDDHHMMSS_name.rollback.sql`.
- Apply migrations via `.\bin\nut.ps1 dbmate up`.
- Never execute destructive operations (`DROP TABLE`, `TRUNCATE`) on production audit tables (`ADR-012`).

---

## 9. Android Mobile Development

Contributions to the `android/` directory must adhere to the [Mobile Architecture Plan](../android/MOBILE_ARCHITECTURE_PLAN.md):
- Follow the 3-tier multi-module architecture: `:core:*`, `:feature:*`, `:app`.
- Domain models in `:core:model` must have zero Android framework dependencies.
- Enforce fail-closed rules in `NutriScoreGrade.kt` (unscored items resolve to `UNKNOWN`).
- Run Gradle unit tests via containerized toolchain:
  `docker compose exec toolchain ./gradlew -p android test`.

---

## 10. Pull Request & Review Checklist

Before submitting a PR for review, confirm:
- [ ] All 15 CI quality gates pass (`.\bin\nut.ps1 ci`).
- [ ] Zero host-dependent build steps or scripts introduced.
- [ ] No hardcoded PII, real hospital names, or clinician IDs present.
- [ ] No Supabase dependencies or environment variables re-introduced.
- [ ] All new public functions and APIs documented in `API_REFERENCE.md`.
- [ ] Significant user-facing changes documented in `CHANGELOG.md`.
