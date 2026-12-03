# Changelog

All notable changes to the NUT-04 NutriScore Kenya digital health platform are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Dates use ISO 8601 format (`YYYY-MM-DD`).

---

## [Unreleased]

Active work in progress for the native Android mobile application expansion and clinical pilot preparations.

### Added
- Created the comprehensive Android architecture and product design blueprint at `android/MOBILE_ARCHITECTURE_PLAN.md`.
- Scaffolding for Android multi-module project in `android/` using Gradle Kotlin DSL (`.kts`), Version Catalog (`libs.versions.toml`), and target modules: `:app`, `:core:model`, `:core:designsystem`, `:core:database`, `:core:network`, `:core:datastore`, `:feature:cart`, `:feature:search`, `:feature:settings`.
- In-progress CameraX 1.3 and Google ML Kit barcode scanning module (`:feature:scanner`) for in-store EAN-13 and UPC-A recognition.
- In-progress Smart Basket optimizer (`:feature:cart`) for household-level NutriScore aggregation and cross-store price comparison.

### Changed
- Standardized `NutriScoreGrade.kt` to enforce a fail-closed `UNKNOWN` status instead of defaulting unscored items to grade `C`.
- Updated documentation suite to reflect the decommissioned Supabase architecture and the self-hosted Docker stack.

### Known Gaps & Tech Debt
- Physical barcode (EAN-13) mappings are incomplete in the local product datasets; unmapped barcodes require server-side name matching fallback.
- Android application UI screens are in development; only `:core:model`, `:core:database`, and `:core:network` unit tests are currently executable.
- Keycloak PKCE client implementation for the Chrome extension is currently a stub in `src/shared/auth-provider.ts` awaiting Stage C wiring.

---

## [1.2.0] - 2026-11-20

Major architecture overhaul, clinical governance transformation, UI/UX audit closure, and complete decommissioning of Supabase.

### Added
- **Self-Hosted Infrastructure Stack:** Deployed PostgreSQL 16 (`dbmate`), Keycloak 26.2.5 (`/auth/*`), PostgREST 12.2.3 (`/api/*`), Caddy 2.9.1 reverse proxy, and lightweight Node.js API service (`services/api/src/server.mjs`).
- **Clinic Admin Dashboard (CAD):** Added multi-tenant administrative web dashboard (`src/ui/src/cad/`) with 12 clinical views for clinician management, patient target assignment, and audit inspection.
- **Dietary Profile Token (DPT) Cryptography:** Implemented privacy-preserving DPT pipeline (`src/shared/dpt.ts`) with Ed25519 signing, DPoP proof verification (`src/shared/dpop.ts`), step-up banding (`BANDS`), and coarse allowlisted nutrient dimensions (`ALLOWLISTED_KEYS`).
- **Append-Only WORM Audit Ledger:** Added tamper-evident audit ledger (`audit.audit_entry`, `audit.audit_roots`) enforcing SHA-256 hash chaining and `NOLOGIN NOBYPASSRLS` service roles (`ADR-012`).
- **Declarative Retailer Adapters:** Added `AdapterRegistry` (`src/extension/adapters/registry.js`) and declarative selector specifications for Quickmart (`specs/quickmart.json`), Naivas (`specs/naivas.json`), and Carrefour (`specs/carrefour.json`).
- **Telemetry Gateway:** Added privacy-preserving telemetry ingestion service (`services/api/src/telemetry-gateway.mjs`) accepting anonymous batch envelopes at `POST /v1/telemetry/batch`.
- **W3C Design Token Pipeline:** Added `scripts/build-tokens.mjs` compiling W3C DTCG tokens into `tokens.theme.css` with `@theme inline` support for Tailwind CSS v4.
- **Automated CI Quality Gates:** Added 15 containerized verification gates in `scripts/` verifying zero tracked secrets, zero hardcoded PII, manifest compliance, contrast ratios, bundle budgets, and safe truncation.
- **Expanded Test Suite:** Expanded Vitest regression coverage to 1,223 tests across 66 test suites with 100% pass rate.

### Changed
- **Host Isolation Policy:** Enforced strict containerized execution via `bin/nut.ps1` and `compose.yaml` (Rule R4 / ADR-002); banned running build tools directly on the host machine.
- **UI Framework Alignment:** Replaced React runtime with Preact preset via Vite aliases in `vite.extension.config.ts` and `vite.cad.config.ts`, reducing bundle sizes.
- **Eager Bundle Budgets:** Reduced eager gzip payloads to strictly meet budgets: Popup 37.26 KB (budget <= 40 KB), Sidepanel 34.27 KB (budget <= 60 KB), Dashboard 69.37 KB (budget <= 70 KB), and CAD 82.09 KB (budget <= 110 KB).
- **Accessible Color Contrasts:** Re-aligned Nutri-Score badge palettes to meet WCAG AA standards (Grade B foreground 6.14:1, Grade C 8.76:1, Grade D 5.95:1, and control borders 3.81:1).
- **Data Retention Enforcement:** Implemented strict 90-day device storage ceiling (`ADR-005`) in `src/extension/background.js` and restricted UI dashboard timeline queries to `today`, `week`, `month`, and `3months`.

### Deprecated
- Deprecated consumer self-signup and consumer-paid Premium subscription tiers in favor of clinic-administered patient onboarding (`ADR-008`).

### Removed
- **Supabase Decommissioning:** Completely removed `@supabase/*` dependencies, Supabase CLI tooling, Edge Functions, and Supabase client code (`ADR-001`).
- **Elimination of PII:** Removed all hardcoded test patient reference codes, clinician identifiers, hospital email domains, and hospital names from source code (`ADR-009`).
- **Direct Google OAuth:** Removed insecure client-side OAuth bypass; authentication delegates strictly to Keycloak OIDC with PKCE.

### Fixed
- Fixed 31 TypeScript compilation errors across UI components and services, achieving clean zero-error `tsc --noEmit` runs.
- Fixed `src/extension/content.js` syntax errors that previously broke content script initialization.
- Fixed timezone and locale sensitivity in `src/ui/src/app/__tests__/setup.ts` ensuring deterministic test runs across all environments.
- Fixed DOM clipping of injected badges on Carrefour grid wrappers by forcing relative positioning and visible overflow.
- Fixed memory leakage in `NutriScoreContentEngine` by migrating processed DOM element tracking to `WeakSet`.

### Security
- Enforced PostgreSQL Row Level Security (`FORCE ROW LEVEL SECURITY`) across all tenant and clinical tables checking `app_private.claims()->>'tenant_id'`.
- Enforced fail-closed validation on product swaps: candidate items without verified nutritional profiles (`review_state >= VERIFIED`) are rejected.
- Enforced complete ban on medical condition strings in DPT payloads to prevent diagnostic data leakage under the Kenya Data Protection Act 2019.

---

## [1.1.0] - 2026-09-28

Thin-client architecture release: catalog migration to remote database and introduction of FSA-NPS 2023 scoring.

### Added
- Signed catalog synchronization in `catalog-sync.js` verifying ES256 release manifests.
- FSA-NPS 2023 scoring engine kernel in `src/extension/engine/fsa-nps.js`.
- Condition-specific health risk evaluation for Diabetes, Hypertension, Renal Disease, and Obesity.
- Retailer adapters for Naivas Supermarket and Carrefour Kenya.
- Initial IndexedDB schema (version 15) for client-side catalog and cart caching.

### Changed
- Removed bundled static product datasets from extension distributable to reduce package size.
- Migrated UI views to Vite build pipeline.

### Fixed
- Addressed product name normalization edge cases on multi-pack grocery listings.

---

## [1.0.0] - 2026-08-08

Initial baseline prototype developed under the JHUB Africa / AfyaVentures programme.

### Added
- Manifest V3 Chrome extension prototype.
- Static nutrient scoring based on embedded Kenya Food Composition Tables (KFCT).
- Basic badge injection on Naivas online store pages.
