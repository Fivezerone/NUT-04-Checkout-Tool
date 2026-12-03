# NUT-04 — Nutri-Score Checkout Tool
## Technical Design Document (TDD)

> **Document Owner:** Lead Systems Architect & Core Engine Team, NUT-04  
> **Status:** Approved — Production Baseline (v2.0)  
> **Standards:** Diátaxis Architecture / Technical Design Document, IEEE 1016-2009  
> **Related Docs:** [System Architecture](./02_System_Architecture_NUT-04.md) · [API Reference](./03_API_Reference_NUT-04.md) · [Android Architecture Plan](../../android/MOBILE_ARCHITECTURE_PLAN.md)

---

## 1. System Overview & Technical Stack

The **NutriScore Kenya Digital Health Platform (`NUT-04`)** is a multi-platform digital health solution operating across digital e-commerce and physical retail environments.

### 1.1 Technical Stack Summary

| Subsystem | Primary Languages | Frameworks & Libraries | Storage & Drivers | Key Responsibilities |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome Extension** | TypeScript 5.8, JavaScript | Manifest V3, Preact 10, Tailwind CSS v4, W3C DTCG Tokens | IndexedDB (`idb` v8 wrapper `db.js`), `chrome.storage.local` | In-page DOM card discovery, Shadow DOM badge injection, client-side FSA-NPS grading. |
| **Android Application** | Kotlin 2.0+ | Jetpack Compose, Material 3, Dagger Hilt 2.51, CameraX 1.3, Google ML Kit | SQLite via Room ORM 2.6+, Jetpack DataStore (Preferences) | In-store barcode scanning, Android Share Sheet receiver, multi-store basket optimizer. |
| **Clinic Admin Dashboard** | TypeScript 5.8 | Preact 10, Vite 6, Tailwind CSS v4, Keycloak JS OIDC | NGINX 1.27 static distribution | Multi-tenant clinician management, patient dietary prescription, audit inspection. |
| **API Microservice** | Node.js 22 LTS | Native Node HTTP, Server-Sent Events, Web Cryptography API | In-memory store + Postgres TCP client | Telemetry batch ingestion, consent register, BFF session store, SSE stream. |
| **Relational Database** | SQL | PostgreSQL 16 (Bookworm), PostgREST 12.2.3, `dbmate` | Docker volume on host storage | Multi-tenant isolation, RLS policies, append-only WORM audit chain. |
| **Ingress & Security** | Caddyfile script | Caddy 2.9.1 (Alpine Linux) | Automated TLS cache | Reverse proxy, path prefix stripping, TLS termination on port 8443. |
| **Identity Authority** | Java (Quarkus) | Keycloak 26.2.5 | PostgreSQL `keycloak` database | OIDC + PKCE authentication, tenant management, RBAC role issuance. |

---

## 2. Core Engine Subsystem Design

```mermaid
flowchart TB
    subgraph EngineKernel["Core Engine Kernel (:core:model & src/extension/engine)"]
        FSA["FsaNpsCalculator<br/>Pure FSA-NPS 2023 Scorer"]
        DISEASE["DiseaseEvaluator<br/>Chronic Condition Guardrails"]
        CATALOG["CommercialCatalogue<br/>Fail-Closed Swap Evaluator"]
        DPT_VERIFY["DptVerifier<br/>Ed25519 & Banding Validator"]
    end

    subgraph Adapters["Retailer Adapter Engine"]
        REGISTRY["AdapterRegistry<br/>Static Adapter Map"]
        SPEC_QM["specs/quickmart.json"]
        SPEC_NV["specs/naivas.json"]
        SPEC_CF["specs/carrefour.json"]
    end

    REGISTRY --> SPEC_QM
    REGISTRY --> SPEC_NV
    REGISTRY --> SPEC_CF

    Adapters -->|"Extracted NutrientVector"| EngineKernel
```

### 2.1 Pure FSA-NPS 2023 Scoring Kernel (`fsa-nps.js` / `FsaNpsCalculator.kt`)
The grading algorithm is implemented as a pure mathematical function with zero I/O and zero framework dependencies:
1. **Canonical Input:** Accepts a `NutrientVector` containing energy (kJ or kcal $\times 4.184$), sugars (g), saturated fat (g), effective sodium (mg), fibre (g), and protein (g) per 100g/ml.
2. **Category Variants:** Evaluates five specialized category calculations:
   - `GENERAL_FOOD`: Standard solid foods.
   - `BEVERAGE`: Liquid beverages with adjusted energy and sugar thresholds.
   - `ADDED_FAT`: Vegetable oils and cooking fats.
   - `CHEESE`: Specialized protein capping exemptions.
   - `RED_MEAT`: Protein limitation rules strictly capped.
3. **Protein Boundary Rule:** In `GENERAL_FOOD`, if negative component points exceed 11 points, protein points are excluded from the positive score unless the product is classified under `CHEESE`.

### 2.2 Disease Risk Evaluator (`health-modes.js` / `DiseaseEvaluator.kt`)
Evaluates products against active clinical health focuses:
- **Diabetes:** Sugars $>22.5\text{g}$, carbohydrates $>60\text{g}$, energy $>400\text{kcal}$.
- **Hypertension:** Sodium $>600\text{mg}$ (or salt $>1.5\text{g}$), saturated fat $>5\text{g}$.
- **Kidney Disease:** Sodium $>600\text{mg}$, potassium $>200\text{mg}$, protein $>15\text{g}$.
- **Obesity:** Energy $>400\text{kcal}$, sugars $>22.5\text{g}$, saturated fat $>5\text{g}$.

### 2.3 Fail-Closed Commercial Catalogue Filter (`src/shared/commercial-catalogue.ts`)
In compliance with **Prime Rule 4**:
- **Review State Guard:** A candidate product swap is **strictly rejected** unless its review state is verified (`review_state >= VERIFIED`).
- **Completeness Guard:** Constrained nutrients must be present in the candidate's profile. Missing or null values are never considered conforming.

---

## 3. Cryptographic Design: Dietary Profile Tokens (DPT)

Implemented in `src/shared/dpt.ts` and `src/shared/dpop.ts` (`ADR-010`).

```mermaid
sequenceDiagram
    participant Clinician as Clinician (CAD Web)
    participant Server as CAD Backend (API)
    participant Client as Client App (Chrome / Android)
    participant Engine as Commercial Filter

    Clinician->>Server: Selects numerical thresholds (e.g. sodium <= 600mg)
    Server->>Server: Bands values upward to discrete tiers (BANDS)
    Server->>Server: Assembles DPT payload (Zero diagnosis strings)
    Server->>Server: Signs payload with Ed25519 private key
    Server-->>Clinician: Displays DPT QR Code
    Client->>Clinician: Scans DPT QR Code
    Client->>Client: Verifies Ed25519 signature & DPoP proof
    Client->>Engine: Evaluates candidate SKU against banded constraints
    Engine-->>Client: Returns conforming swap candidates
```

### 3.1 Privacy Invariants
1. **Zero Medical Diagnoses:** Network tokens contain **no medical condition strings** (`/diabetes/i`, `/hypertension/i`, `/renal/i`).
2. **Dimension Allowlist:** Tokens permit only the 6 coarse allowlisted dimensions (`ALLOWLISTED_KEYS`). Sensitive renal dimensions (`protein`, `potassium`, `phosphorus`) are kept strictly on-device (`DEVICE_ONLY_KEYS`).
3. **Discrete Step-Up Banding:** Continuous thresholds are rounded upward to standardized discrete tiers (`BANDS`), preventing attribute inference attacks.

---

## 4. Tamper-Evident WORM Audit Ledger Design

Implemented in `db/migrations/0001_baseline.sql` and `services/api/src/audit/verifier.mjs` (`ADR-012`).

### 4.1 Cryptographic Hash Chaining
Every write to `audit.audit_entry` calculates a cryptographic SHA-256 hash chaining the current row with the previous row:
$$\text{RowHash}_n = \text{SHA-256}(\text{RowHash}_{n-1} \mathbin{\Vert} \text{TenantID} \mathbin{\Vert} \text{ActorID} \mathbin{\Vert} \text{Action} \mathbin{\Vert} \text{Payload} \mathbin{\Vert} \text{Timestamp})$$

### 4.2 Immutability Guarantees
- Multi-tenant application roles are created with `NOLOGIN NOBYPASSRLS`.
- PostgreSQL triggers block any `UPDATE`, `DELETE`, or `TRUNCATE` operations against `audit.audit_entry`.
- Periodic audit roots are anchored in `audit.audit_roots` for external verification via `.\bin\nut.ps1 verify:audit`.

---

## 5. Android Mobile Architecture & Offline Storage

Detailed specification in `android/MOBILE_ARCHITECTURE_PLAN.md`.

```mermaid
flowchart TD
    subgraph UI["UI & Feature Layer (Jetpack Compose)"]
        ScannerView["BarcodeScannerScreen (CameraX Viewfinder)"]
        ShareView["ShareReceiverActivity (Modal Bottom Sheet)"]
        CartView["CartScreen (Smart Basket Hub)"]
        SearchView["SearchScreen (Omni-Search)"]
    end

    subgraph Domain["Domain Layer (:core:model)"]
        FSA_KOTLIN["FsaNpsCalculator"]
        DISEASE_KOTLIN["DiseaseEvaluator"]
    end

    subgraph Data["Data & Persistence Layer"]
        ROOM_DB[("Room ORM SQLite<br/>(CartItemEntity, ProductCacheEntity)")]
        DATASTORE["Jetpack DataStore<br/>(Health Modes, Auth Tokens)"]
        WORKER["WorkManager Jobs<br/>(90-Day Retention, Catalog Delta Sync)"]
    end

    ScannerView --> FSA_KOTLIN
    ShareView --> FSA_KOTLIN
    CartView --> FSA_KOTLIN
    SearchView --> ROOM_DB

    FSA_KOTLIN --> ROOM_DB
    DISEASE_KOTLIN --> ROOM_DB
    WORKER --> ROOM_DB
```

### 5.1 Offline Room Database Topology
- **`CartItemEntity`:** Composite primary key `[retailer, product_id]`, storing quantity, price snapshot, and grade snapshot.
- **`ProductCacheEntity`:** Embedded offline SKU index with secondary index on `ean_13` for instant physical barcode lookup.
- **90-Day Retention Enforcement (`ADR-005`):** Android `WorkManager` runs a daily scheduled worker executing `DELETE FROM cart_items WHERE added_at < :ninetyDaysCutoff`.
