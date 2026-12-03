# NutriScore Kenya (NUT-04) — Release & Architecture Documentation

Official production release documentation for the **NutriScore Kenya Digital Health Platform (`NUT-04`)**.

NutriScore Kenya operates as an evidence-grounded nutritional intelligence and clinical decision-support ecosystem. It combines a **Manifest V3 Chrome Extension** for real-time online grocery shopping assistance, a **Clinic Admin Dashboard (CAD)** for healthcare providers, and an in-progress **Standalone Native Android Companion App** (`android/`) for physical in-store shopping.

---

## 1. Release & System Status

| Metric / Dimension | Verified Current Status | Source Reference |
| :--- | :--- | :--- |
| **Extension Version** | `1.1.0` | `src/extension/manifest.json` |
| **Platform Target** | Chrome 116+ (MV3) / Android 14+ (API 34, min API 26) | `manifest.json`, `android/build.gradle.kts` |
| **Scoring Algorithm** | FSA-NPS 2023 revision (5-tier: General, Beverage, Added Fat, Cheese, Red Meat) | `src/extension/engine/fsa-nps.js`, `android/core/model/.../FsaNpsCalculator.kt` |
| **Retailer Support** | Naivas (`naivas.online`), Carrefour Kenya (`carrefour.ke`), Quickmart (`quickmart.co.ke`) | `src/extension/adapters/specs/*.json` |
| **Backend Architecture** | Self-hosted Docker stack: Postgres 16, Keycloak 26, PostgREST 12, Caddy 2, Node API | `compose.yaml`, `infra/caddy/Caddyfile`, `services/api/` |
| **Identity & Access** | Keycloak OIDC PKCE (Realm `nutriscore`, clinical tenant isolation) | `infra/keycloak-realm.json`, `ADR-008` |
| **Clinical Prescriptions** | Dietary Profile Tokens (DPT) with Ed25519 signatures and zero diagnosis strings | `src/shared/dpt.ts`, `ADR-010` |
| **Audit Ledger** | Append-only WORM ledger with SHA-256 hash chaining (`NOLOGIN NOBYPASSRLS`) | `db/migrations/0001_baseline.sql`, `ADR-012` |
| **Test Suite Health** | 1,223 tests passing across 66 test suites (100% pass rate) | Vitest runner (`npm test`) |
| **Static Verification** | 0 TypeScript errors (`tsc --noEmit`), 0 ESLint errors | CI Toolchain (`scripts/`) |
| **Build Budgets** | Popup: 37.26 KB (<=40 KB), Sidepanel: 34.27 KB (<=60 KB), Dashboard: 69.37 KB (<=70 KB) | `scripts/check-budget.mjs` |

---

## 2. Component Maturity Matrix

Every subsystem is mapped to an objective lifecycle classification:

| Subsystem | Directory | Lifecycle Status | Test Health | Known Limitations / Technical Debt |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome Extension Core** | `src/extension/` | `Production` | 100% Pass | Requires Chrome 116+ for reliable side panel user gestures. |
| **Shopper UI Surfaces** | `src/ui/src/app/` | `Production` | 100% Pass | Shared stylesheet `tokens.theme.css` shared across all entrypoints. |
| **Clinic Admin Dashboard** | `src/ui/src/cad/` | `Beta` | 100% Pass | Keycloak authentication wired; awaiting hospital multi-center pilot. |
| **Backend API Service** | `services/api/` | `Production` | 100% Pass | Lightweight HTTP server; Redis L1 cache not yet enabled in dev compose. |
| **PostgreSQL & Migrations** | `db/migrations/` | `Production` | Verified | Forward-only SQL migrations managed via `dbmate`. |
| **Ingress & Security** | `infra/caddy/` | `Production` | Verified | Enforces TLS termination on port 8443, proxying to PostgREST and Keycloak. |
| **DPT & Cryptography** | `src/shared/` | `Production` | 100% Pass | DPoP replay cache bounded to 5,000 entries. |
| **Android Mobile App** | `android/` | `In Development` | Core Models Pass | Scaffold complete; CameraX scanner and Smart Basket UI in progress. |
| **In-Store Barcode Engine** | `android/feature/scanner` | `Planned` | Not Started | Spec defined in `android/MOBILE_ARCHITECTURE_PLAN.md`. |
| **Supabase Services** | Legacy | `Deprecated` | Removed | Superseded by plain Postgres + Keycloak + PostgREST (`ADR-001`). |

---

## 3. System Architecture & Topology

The platform coordinates real-time grocery evaluation and clinical compliance across multiple client form factors:

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        EXT["Chrome Extension (MV3)<br/>Content Script + Service Worker<br/>Popup / Sidepanel / Dashboard"]
        AND["Android Application<br/>Kotlin + Jetpack Compose<br/>Share Sheet / Barcode / Omni-Search"]
        CAD["Clinic Admin Dashboard<br/>Preact 10 + Tailwind v4<br/>Tenant & Patient Care Management"]
    end

    subgraph Gateway["Ingress & Routing Layer"]
        CADY["Caddy Reverse Proxy (:8080 / :8443)<br/>Reverse proxies /api, /v1, /auth, /cad"]
    end

    subgraph CoreServices["Microservices & Data Layer"]
        AUTH["Keycloak 26.2.5 (Quarkus)<br/>OIDC + PKCE / Realm: nutriscore"]
        REST["PostgREST 12.2.3<br/>Row Level Security (RLS)"]
        NODE["Node.js API Microservice (:4000)<br/>Telemetry Gateway & Consent Register"]
        DB[("PostgreSQL 16 (Bookworm)<br/>Schemas: app, iam, clinical, audit")]
    end

    EXT -->|"HTTPS / :8080"| CADY
    AND -->|"HTTPS / :8080"| CADY
    CAD -->|"HTTPS / :8080"| CADY

    CADY -->|"/auth/*"| AUTH
    CADY -->|"/api/*"| REST
    CADY -->|"/v1/*"| NODE
    CADY -->|"/cad/*"| CAD

    REST --> DB
    NODE --> DB
    AUTH --> DB
```

---

## 4. How It Works

### 4.1 Real-Time Supermarket Scoring (Chrome Extension)
1. **DOM Discovery:** `NutriScoreContentEngine` in `src/extension/content.js` monitors e-commerce web pages using `MutationObserver` and `NutriScanner`.
2. **Adapter Routing:** Selects the appropriate retailer specification (`specs/quickmart.json`, `specs/naivas.json`, `specs/carrefour.json`) via `AdapterRegistry`.
3. **Scoring Dispatch:** Content scripts send batched product metadata (`CHECK_PRODUCT_SCORES_BATCH`, max 64 items) to `src/extension/background.js`.
4. **Local Evaluation:** The service worker checks IndexedDB `NutriScoreDB`, matches the product against the local catalog, computes the FSA-NPS 2023 grade ($A$ to $E$), and appends active disease flags.
5. **Badge Injection:** `NutriSharedUI` renders accessible, WCAG-compliant badges (`src/extension/adapters/grade-colors.js`) into isolated Shadow DOM containers.

### 4.2 Clinical Dietary Prescriptions (Dietary Profile Tokens)
1. A clinician accesses the **Clinic Admin Dashboard (`src/ui/src/cad/`)**, authenticated via Keycloak.
2. The clinician selects numerical dietary limits for a patient (e.g., maximum 600 mg sodium, 22.5 g sugar per 100 g).
3. The platform generates an Ed25519-signed **Dietary Profile Token (DPT)** (`src/shared/dpt.ts`).
4. In compliance with **ADR-010**, the token contains **zero medical diagnoses** and **zero patient identifiers**.
5. The shopper imports the DPT via QR code or session pairing into the Chrome Extension or Android app.
6. The client evaluates candidate products against token constraints, enforcing fail-closed rules (`review_state >= VERIFIED`).

---

## 5. Quickstart & Host Isolation (Rule R4)

Under **Rule R4** ([AGENTS.md](../AGENTS.md)), running `node`, `npm`, `python`, or `psql` directly on the host machine is strictly forbidden. All operations execute inside Docker:

```powershell
# Windows PowerShell
.\bin\nut.ps1 ci         # Run the full 15-gate CI validation suite
.\bin\nut.ps1 test       # Run the 1,223 Vitest regression tests
.\bin\nut.ps1 build      # Compile the UI, CAD, and extension bundles
.\bin\nut.ps1 up         # Spin up the local PostgreSQL, Keycloak, PostgREST, and Caddy stack
```

```bash
# POSIX / Linux / macOS
./bin/nut ci
./bin/nut test
./bin/nut build
./bin/nut up
```

### Loading the Chrome Extension
1. Execute `.\bin\nut.ps1 build` to populate `./dist/extension`.
2. Open Google Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (toggle in upper right).
4. Click **Load unpacked** and select `./dist/extension` from this repository.

---

## 6. Project Directory Tree

```
├── .github/workflows/ci.yml       # GitHub Actions CI definition
├── AGENTS.md                      # Binding architecture and host isolation rules
├── android/                       # Standalone Native Android Application
│   ├── MOBILE_ARCHITECTURE_PLAN.md# Authoritative mobile blueprint
│   ├── app/                       # Android app shell and entrypoint
│   ├── core/                      # Core models, database, network, designsystem
│   └── feature/                   # Feature modules (scanner, cart, search, settings)
├── bin/                           # Orchestration CLI wrappers (nut, nut.ps1)
├── db/migrations/                 # Plain SQL database migrations (dbmate)
├── docker/                        # Dockerfiles (toolchain, cad, compose definitions)
├── Docs/                          # Authoritative architectural documentation suite
│   ├── adr/                       # Numbered Architecture Decision Records (001-014)
│   ├── Architecture/              # Living blueprints (system-overview, data-flow)
│   ├── operations/                # Runbooks, checklists, and blast radius maps
│   └── System documentation/      # Diátaxis-aligned technical specifications
├── infra/                         # Infrastructure configs (Caddyfile, Keycloak realm)
├── NUT-04_Release_Documentation/  # Official release documentation and runbooks
├── scripts/                       # Automated quality gate verification scripts
├── services/api/                  # Node.js API microservice (Telemetry & BFF)
└── src/                           # Primary source code
    ├── extension/                 # Chrome MV3 extension (content scripts, service worker)
    ├── shared/                    # Cryptographic contracts, DPT, and claims
    └── ui/                        # Preact UI surfaces (popup, sidepanel, dashboard, CAD)
```

---

## 7. Documentation Cross-Reference Map

- **[Changelog](CHANGELOG.md):** Complete version history and milestone breakdown.
- **[Installation Guide](INSTALL.md):** Production setup and containerized deployment.
- **[API Reference](API_REFERENCE.md):** Complete specification of runtime messages and HTTP endpoints.
- **[Rollback Runbook](ROLLBACK_RUNBOOK.md):** Operational triage and disaster recovery procedures.
- **[Contributing Guidelines](CONTRIBUTING.md):** Branching rules, conventional commits, and quality gates.
- **[Mobile Architecture Plan](../android/MOBILE_ARCHITECTURE_PLAN.md):** Comprehensive engineering plan for Android.
