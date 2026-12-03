# NUT-04 — Nutri-Score Checkout Tool
## System Architecture & Technical Specification

> **Document Owner:** Technical Lead & Architecture Team, NUT-04  
> **Status:** Approved — Authoritative Production Architecture (v2.0)  
> **Standards:** Diátaxis Architecture/Reference, C4 Model (Context → Containers → Components), IEEE 1471  
> **Related Docs:** [PRD](./01_PRD_NUT-04.md) · [API Reference](./03_API_Reference_NUT-04.md) · [Engineering Runbook](./04_Engineering_Runbook_NUT-04.md) · [Android Architecture Plan](../../android/MOBILE_ARCHITECTURE_PLAN.md)

---

## Document Control

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| **0.1** | 2026-06-15 | Kibet | Initial skeleton created. |
| **1.0** | 2026-08-08 | Architecture Team | Baseline extension prototype documented. |
| **1.1** | 2026-08-10 | Architecture Team | Data models rewritten for flexible database design; ADR-005 offline-first pivot. |
| **2.0** | 2026-11-20 | Architecture Team | Comprehensive platform overhaul: Supabase decommissioned (ADR-001); containerized stack (Postgres 16, Keycloak 26, PostgREST 12, Caddy 2, Node API); CAD multi-tenant architecture added (ADR-008); DPT cryptography (ADR-010); WORM audit ledger (ADR-012); 3-tier DTCG design tokens (ADR-011); Android mobile companion expansion incorporated (ADR-014). |

---

## 1. Executive System Summary

The **NutriScore Kenya Digital Health Platform (`NUT-04`)** delivers evidence-grounded nutritional intelligence and clinical dietary decision support across Kenyan grocery retail environments. 

The platform operates across three interconnected tiers:
1. **Shopper Clients:**
   - **Chrome Manifest V3 Extension (`src/extension/`):** Real-time nutritional grading, condition alerts, and healthy product swap recommendations across online supermarkets (**Naivas**, **Carrefour Kenya**, **Quickmart**).
   - **Native Android Application (`android/`):** A standalone mobile companion providing physical in-store package barcode scanning (CameraX + ML Kit), Android Share Sheet (`ACTION_SEND`) integration, multi-retailer omni-search, and an offline-first Smart Basket optimizer.
2. **Clinical Administration Tier:**
   - **Clinic Admin Dashboard (`src/ui/src/cad/`):** A multi-tenant administrative portal for licensed clinicians (KMPDC/KNDI verified) to manage patient cohorts, configure dietary boundaries, and issue cryptographic **Dietary Profile Tokens (DPT)**.
3. **Core Infrastructure Tier:**
   - A self-hosted, sovereign Docker microservices mesh combining **Caddy 2.9.1**, **Keycloak 26.2.5 (Quarkus)**, **PostgREST 12.2.3**, a dedicated **Node.js API Microservice**, and **PostgreSQL 16**.

---

## 2. Project Status & Component Maturity Matrix

| Subsystem / Component | Repository Path | Lifecycle Status | Verification / Test Status | Known Limitations & Technical Debt |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome Extension Engine** | `src/extension/` | `Production` | 100% Pass (1,223 tests) | Requires Chrome 116+ for reliable side panel user gestures. |
| **Retailer Adapters** | `src/extension/adapters/` | `Production` | Verified on live stores | Declarative selectors require periodic updates when retailers alter DOM. |
| **Shopper UI Surfaces** | `src/ui/src/app/` | `Production` | Eager gzip budget compliant | Single CSS bundle (`tokens.theme.css`) shared across surfaces. |
| **Clinic Admin Dashboard** | `src/ui/src/cad/` | `Beta` | 100% Pass (82 KB gz) | Keycloak OIDC wired; awaiting hospital multi-center clinical trials. |
| **Dietary Profile Token (DPT)** | `src/shared/dpt.ts` | `Production` | Cryptographically verified | Replay cache bounded to 5,000 entries; device dimensions kept local. |
| **Node.js API Service** | `services/api/` | `Production` | 100% Pass | In-memory store fallback; Redis L1 cache disabled in local dev compose. |
| **PostgreSQL & Migrations** | `db/migrations/` | `Production` | Forward SQL (dbmate) | Audit tables enforce append-only; updates and truncations strictly blocked. |
| **Gateway & Routing** | `infra/caddy/` | `Production` | HTTP/2 & TLS verified | Port 8080 (plain HTTP dev) and 8443 (internal TLS). |
| **Android Mobile Core** | `android/core/` | `In Development` | Unit tests pass | Core models, database, and network pass; UI implementation active. |
| **Android In-Store Scanner** | `android/feature/scanner` | `Planned` | Architected (Milestone 2) | EAN-13 mapping table requires expansion for regional Kenyan SKUs. |
| **Supabase Services** | Legacy | `Deprecated` | Removed (`ADR-001`) | Completely decommissioned; zero active Supabase code remaining. |

---

## 3. C4 Architecture Specification

### 3.1 Level 1: System Context Diagram

```mermaid
flowchart TD
    Shopper([Kenyan Grocery Shopper])
    Clinician([Verified Clinician / Dietician])

    subgraph NUT04["NutriScore Kenya Digital Health Platform"]
        Platform["NUT-04 Ecosystem<br/>(Chrome Extension, Android App, CAD, Core API)"]
    end

    subgraph Retailers["Kenyan Supermarket Platforms"]
        Naivas["Naivas Supermarket<br/>(naivas.online)"]
        Carrefour["Carrefour Kenya<br/>(carrefour.ke)"]
        Quickmart["Quickmart Kenya<br/>(quickmart.co.ke)"]
    end

    subgraph AuthAuthority["Identity Authority"]
        Keycloak["Keycloak 26 OIDC<br/>(Tenant & Role Management)"]
    end

    Shopper -->|"Browses groceries online"| Retailers
    Shopper -->|"Receives real-time grades & swap advice"| Platform
    Shopper -->|"Scans barcodes in physical stores"| Platform
    Clinician -->|"Prescribes dietary limits & issues DPTs"| Platform
    Platform -->|"Authenticates sessions & roles"| Keycloak
    Platform -->|"Scrapes & matches e-commerce DOM"| Retailers
```

---

### 3.2 Level 2: Container Topology Diagram

```mermaid
flowchart TB
    subgraph ClientTier["Client Application Tier"]
        EXT["Chrome Extension MV3<br/>(content.js, background.js, popup, sidepanel)"]
        AND["Android Mobile Companion<br/>(Kotlin + Jetpack Compose, Room ORM, CameraX)"]
        CAD["Clinic Admin Dashboard<br/>(Preact 10 + Tailwind v4 SPA)"]
    end

    subgraph IngressTier["Ingress & Gateway Layer"]
        CADDY["Caddy Reverse Proxy (:8080 / :8443)<br/>Reverse proxies /api, /v1, /auth, /cad"]
    end

    subgraph ServiceTier["Microservices & Business Logic Tier"]
        KEYCLOAK["Keycloak 26.2.5 (Quarkus)<br/>OIDC + PKCE / Realm: nutriscore"]
        POSTGREST["PostgREST 12.2.3<br/>RESTful API with Row Level Security"]
        NODEAPI["Node.js API Microservice (:4000)<br/>Telemetry Gateway, Consent Register, BFF"]
    end

    subgraph DataTier["Data Persistence Tier"]
        POSTGRES[("PostgreSQL 16 (Bookworm)<br/>Schemas: app, iam, clinical, commercial, audit")]
        IDB[("IndexedDB (Client-side)<br/>NutriScoreDB (Extension Cache)")]
        ROOM[("Room SQLite (Mobile-side)<br/>NutriScoreDatabase (Android Cache)")]
    end

    EXT -->|"HTTPS :8080"| CADDY
    AND -->|"HTTPS :8080"| CADDY
    CAD -->|"HTTPS :8080"| CADDY

    EXT -.->|"Local IDB Reads"| IDB
    AND -.->|"Local SQLite Reads"| ROOM

    CADDY -->|"/auth/*"| KEYCLOAK
    CADDY -->|"/api/*"| POSTGREST
    CADDY -->|"/v1/*"| NODEAPI
    CADDY -->|"/cad/*"| CAD

    POSTGREST -->|"Postgres TCP :5432"| POSTGRES
    NODEAPI -->|"Postgres TCP :5432"| POSTGRES
    KEYCLOAK -->|"Postgres TCP :5432"| POSTGRES
```

---

### 3.3 Level 3: Component Breakdown (Chrome Extension Core)

```mermaid
flowchart LR
    subgraph RetailerWebPage["Retailer Web Page Context"]
        DOM["Product Cards DOM"]
        OBS["MutationObserver / NutriScanner"]
        ADAPT["RetailerAdapter (Declarative Spec)"]
        SHADOW["Shadow DOM (NutriSharedUI)"]
    end

    subgraph ExtensionWorker["Service Worker (background.js)"]
        ROUTER["Message Router (onMessage)"]
        FSA["FSA-NPS 2023 Scorer"]
        DISEASE["Disease Risk Evaluator"]
        DPT["DPT Constraint Evaluator"]
        ALARMS["Chrome Alarms Manager"]
    end

    subgraph LocalStorage["Browser Storage"]
        IDB_LOCAL[("NutriScoreDB (IndexedDB)")]
        CHROME_STORAGE[("chrome.storage.local")]
    end

    DOM --> OBS
    OBS --> ADAPT
    ADAPT -->|"CHECK_PRODUCT_SCORES_BATCH"| ROUTER
    ROUTER --> FSA
    ROUTER --> DISEASE
    ROUTER --> DPT
    ROUTER <--> IDB_LOCAL
    ROUTER <--> CHROME_STORAGE
    ROUTER -->|"Scored Grade & Warnings"| SHADOW
    ALARMS -->|"Purge > 90 Days"| IDB_LOCAL
```

---

## 4. Data Flow & Security Architecture

### 4.1 Product Discovery & Scoring Pipeline
1. **DOM Extraction:** When a shopper views products on Naivas, Carrefour, or Quickmart, `NutriScanner` extracts the product title, price, retailer ID, and anchor URL.
2. **Batch Dispatch:** Content scripts batch up to 64 items into `CHECK_PRODUCT_SCORES_BATCH`, transmitting them to `src/extension/background.js`.
3. **Canonical Resolution:** The service worker resolves product identifiers against `NutriScoreDB`.
4. **Algorithmic Evaluation:**
   - Computes FSA-NPS 2023 points and grade ($A$ to $E$).
   - Assesses condition-specific rules: Diabetes (sugars $>22.5\text{g}$, carbs $>60\text{g}$, energy $>400\text{kcal}$), Hypertension (sodium $>600\text{mg}$, sat fat $>5\text{g}$), Kidney (sodium $>600\text{mg}$, potassium $>200\text{mg}$, protein $>15\text{g}$), Obesity ($>400\text{kcal}$, $>22.5\text{g}$ sugar).
   - Filters candidate swaps: strictly requires `review_state >= VERIFIED`.
5. **DOM Badge Rendering:** Renders accessible SVG badges into isolated Shadow DOM containers, avoiding retailer style contamination.

### 4.2 Dietary Profile Token (DPT) Cryptographic Lifecycle
In accordance with **ADR-010**:
- **Zero Diagnosis Leakage:** Network tokens contain **no medical condition strings**.
- **Coarse Numerical Limits:** Tokens encode only allowlisted dimensions (`ALLOWLISTED_KEYS`: sugars, carbs, sodium, sat fat, calories, fibre).
- **Mathematical Banding:** Continuous thresholds are rounded upward to standardized discrete tiers (`BANDS`), preventing attribute inference attacks.
- **Ed25519 Cryptographic Signatures:** Tokens are signed by the issuing clinic using asymmetric keys; clients verify signatures locally before applying constraints.

### 4.3 Data Retention & Privacy Boundaries (ADR-005)
- **Client Storage Ceiling (90 Days):** All client-side shopping logs and price caches older than **3 calendar months (90 days)** are permanently deleted via daily alarms. UI timeline queries are restricted to `today`, `week`, `month`, and `3months`.
- **Clinical Data Localization (20 Years):** Server-side clinical baseline records are retained for 20 years in compliance with Section 46 of the Kenya Data Protection Act 2019 and Ministry of Health regulations.
- **WORM Audit Trail:** Audit records in `audit.audit_entry` enforce SHA-256 hash chaining. Updates and deletions are prevented by database triggers (`ADR-012`).

---

## 5. Technology Stack Summary

| Layer | Component | Technologies |
| :--- | :--- | :--- |
| **Extension** | Runtime, UI, Storage | Manifest V3, TypeScript 5.8, Preact 10, Tailwind CSS v4, W3C DTCG Tokens, IndexedDB. |
| **Mobile** | Standalone App | Kotlin 2.0, Jetpack Compose, Material 3, Room ORM, CameraX 1.3, ML Kit, Retrofit 2. |
| **CAD Dashboard**| Admin SPA | Preact 10, Vite 6, Tailwind CSS v4, Lucide Icons, Keycloak JS OIDC. |
| **Ingress** | API Gateway | Caddy 2.9.1 (Alpine Linux), HTTP/2, automated TLS termination. |
| **API Service** | Microservice | Node.js 22 LTS, Native HTTP, Server-Sent Events, SHA-256 Crypto. |
| **Database** | RDBMS & REST | PostgreSQL 16 (Bookworm), PostgREST 12.2.3, `dbmate` migration engine. |
| **Identity** | IdP & IAM | Keycloak 26.2.5 (Quarkus runtime), OAuth 2.0 / OIDC with PKCE. |
| **Toolchain** | Host Isolated CI | Docker 24+, Docker Compose v2, PowerShell 7 / Bash orchestration CLI. |
