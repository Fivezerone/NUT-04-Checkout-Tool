# NUT-04 — Nutri-Score Checkout Tool
## API Reference — Extension, Microservices & Mobile Contracts

> **Document Owner:** Technical Lead & API Working Group, NUT-04  
> **Status:** Approved — Authoritative API Reference (v2.0)  
> **Standards:** Diátaxis Reference, OpenAPI 3.1 / JSON Schema Draft-07  
> **Related Docs:** [System Architecture](./02_System_Architecture_NUT-04.md) · [PRD](./01_PRD_NUT-04.md) · [Release API Reference](../../NUT-04_Release_Documentation/API_REFERENCE.md)

---

## 1. Protocol Architecture & Ingress Map

The platform exposes four distinct interface boundaries coordinated through the **Caddy 2.9.1 Reverse Proxy** on ports `8080` (HTTP) and `8443` (TLS):

```mermaid
flowchart LR
    BrowserExt["Chrome Extension (MV3)"]
    AndroidApp["Android Mobile App"]
    CadPortal["Clinic Admin Dashboard"]

    Gateway["Caddy Gateway (:8080 / :8443)"]

    NodeService["Node.js API Service (:4000)"]
    PostgrestSvc["PostgREST Engine (:3000)"]
    KeycloakSvc["Keycloak OIDC (:8080)"]

    BrowserExt --> Gateway
    AndroidApp --> Gateway
    CadPortal --> Gateway

    Gateway -->|"/v1/*"| NodeService
    Gateway -->|"/api/*"| PostgrestSvc
    Gateway -->|"/auth/*"| KeycloakSvc
```

| Ingress Route | Destination Service | Protocol & Auth Model |
| :--- | :--- | :--- |
| `POST /v1/telemetry/batch` | `api:4000` | HTTP POST; Anonymous privacy envelope with batch idempotency index. |
| `POST /v1/consent` | `api:4000` | HTTP POST; Bearer JWT authenticated. |
| `GET /v1/stream/events` | `api:4000` | Server-Sent Events (SSE); continuous administrative/price stream. |
| `GET /api/catalog_products` | `postgrest:3000` | HTTP GET; PostgREST RLS filtered by JWT claims. |
| `GET /api/clinical_records` | `postgrest:3000` | HTTP GET; RLS enforced by `app_private.claims()->>'tenant_id'`. |
| `POST /auth/realms/nutriscore/...`| `keycloak:8080` | OIDC Authorization Code Flow with PKCE. |

---

## 2. Chrome Extension Internal Message Contract

Communication between Content Scripts, UI surfaces, and `src/extension/background.js` uses `chrome.runtime.sendMessage`.

### 2.1 Action Registry & Message Signatures

| Action Identifier | Sender Context | Parameters | Response Payload | Description & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `CHECK_PRODUCT_SCORE` | Content Script | `{ retailer: string, payload: ProductPayload }` | `{ status: "SUCCESS", data: ScoredProduct }` | Scores product, resolves disease flags, caches price in IndexedDB. |
| `CHECK_PRODUCT_SCORES_BATCH`| Content Script | `{ retailer: string, payloads: ProductPayload[] }`| `{ status: "SUCCESS", results: BatchResult[] }` | Scores up to 64 items (`MAX_BATCH_ITEMS = 64`) sequentially. |
| `LOG_CART_ADD` | Content Script | `{ payload: CartItemPayload }` | None (Async) | Logs cart addition to `NutriScoreDB.logCartEvent`; broadcasts `CART_UPDATED`. |
| `SYNC_CART_STATE` | Content Script | `{ payload: { retailer, capturedAt, items } }` | `{ status: "SUCCESS" \| "STALE" \| "ERROR" }` | Updates active cart snapshot; discards out-of-order snapshots. |
| `REMOVE_CART_ITEM` | Content Script | `{ payload: { retailer, productId } }` | None (Async) | Deletes item from cart store; broadcasts `CART_UPDATED`. |
| `CART_CLEARED` | Content Script | `{ retailer: string }` | None (Async) | Clears all cart items for retailer; broadcasts `CART_UPDATED`. |
| `ORDER_PLACED` | Content Script | `{ retailer: string }` | None (Async) | Marks cart items as purchased in local ledger; broadcasts `CART_UPDATED`. |
| `OPEN_SIDE_PANEL_SWAPS` | Content Script | `{ payload: object }` | None | Opens side panel on tab and broadcasts `FOCUS_SWAP_CANDIDATES`. |
| `CHECK_TIER` | UI / Content | `{ userId?: string }` | `{ tier: "basic" \| "premium" }` | Resolves tier from cached OIDC session or memoized entitlement. |
| `REFRESH_ENTITLEMENT` | UI | None | `{ tier: "basic" \| "premium" }` | Clears memo and refreshes entitlement from `NutriEntitlement`. |

### 2.2 Product Evaluation DTO Schema

```typescript
interface ProductPayload {
  product_name: string;
  retailer_product_id: string | null;
  price: number | null;
  url: string | null;
  name_hash: string | null;
}

interface ScoredProduct {
  productId: string;
  product_name: string;
  retailer: "NAIVAS" | "CARREFOUR" | "QUICKMART";
  nutriscore_grade: "A" | "B" | "C" | "D" | "E" | "UNKNOWN";
  scoringStatus: "computed" | "insufficient_data" | "not_attempted";
  score: number;
  fsaCategory: "GENERAL_FOOD" | "BEVERAGE" | "ADDED_FAT" | "CHEESE" | "RED_MEAT";
  isExcluded: boolean;
  algorithmVersion: "FSA-NPS-2023";
  nutritional_profile_display: {
    energy_kj: number | null;
    fat_g: number | null;
    sat_fat_g: number | null;
    carbs_g: number | null;
    sugars_g: number | null;
    fibre_g: number | null;
    protein_g: number | null;
    sodium_mg: number | null;
    potassium_mg: number | null;
  };
  diseaseWarnings: Array<{
    disease: string;
    condition: string;
    triggerQuantity: string;
  }>;
  diseaseDisclaimer: string;
  matchInfo: {
    matched: boolean;
    matchMethod: "product_id" | "exact_name" | "normalized_name" | "url";
    confidence: "high" | "medium" | "low";
  };
}
```

---

## 3. Node.js API Microservice Endpoints

Implemented in `services/api/src/server.mjs`.

### 3.1 Telemetry Batch Ingestion (`POST /v1/telemetry/batch`)
- **Headers:** `Content-Type: application/json`
- **Request Body:**
  ```json
  {
    "batch_id": "01JDJ5K6M7N8P9Q0R1S2T3U4V5",
    "sent_at": "2026-11-20T10:00:00.000Z",
    "events": [
      {
        "event_id": "01JDJ5K6M7N8P9Q0R1S2T3U4V6",
        "event_type": "product_graded",
        "occurred_at": "2026-11-20T09:59:30.000Z",
        "category_hash": "b2c3d4e5",
        "grade": "A",
        "retailer": "CARREFOUR"
      }
    ]
  }
  ```
- **Response:** `200 OK`: `{"status": "accepted", "processed_count": 1, "errors": []}`.

### 3.2 Consent Ledger Management (`POST /v1/consent`)
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <JWT>`
- **Request Body:**
  ```json
  {
    "subject_id": "usr-test-subject-01",
    "consent_type": "research_cohort",
    "granted": true,
    "version": "2026-11-v1"
  }
  ```
- **Response:** `201 Created`: `{"status": "recorded", "consent_id": "cns-01JDJ5"}`.

### 3.3 Server-Sent Events (`GET /v1/stream/events`)
- **Headers:** `Accept: text/event-stream`
- **Stream Output:** Real-time event notifications for administrative sessions and live catalog price changes.

---

## 4. PostgREST Database API Endpoints

PostgREST exposes database tables under `/api/*` with PostgreSQL Row Level Security (RLS) enforcement.

| Route | Method | Required Scope / Role | Description |
| :--- | :--- | :--- | :--- |
| `/api/catalog_products` | `GET` | `anon` / `authenticated` | Filter products by retailer and grade. |
| `/api/catalog_releases` | `GET` | `anon` / `authenticated` | Retrieve signed release manifests for catalog synchronization. |
| `/api/clinical_records` | `GET`, `POST`| `svc_clinical` | Multi-tenant clinical baseline records (tenant isolated). |
| `/api/tenants` | `GET` | `svc_provisioning` | Tenant administrative definitions. |

---

## 5. Keycloak OIDC Authentication Contract

Identity management is handled by **Keycloak 26.2.5** under realm `nutriscore`.

- **Discovery Endpoint:** `GET /auth/realms/nutriscore/.well-known/openid-configuration`
- **Token Grant Endpoint:** `POST /auth/realms/nutriscore/protocol/openid-connect/token`
  - Grant Types: `authorization_code` (with PKCE `code_verifier`), `refresh_token`.
- **Token Validation:** Verified via public JSON Web Key Set (JWKS) published at `/auth/realms/nutriscore/protocol/openid-connect/certs`.

---

## 6. Android Mobile Network Service Contract

Defined in `:core:network` (`ke.co.nutriscore.core.network.api.NutriScoreApiService`).

### 6.1 Multi-Retailer Search (`GET /api/v1/products/search`)
- **Parameters:** `query` (string), `retailer` (optional string), `category` (optional string), `limit` (int, default 50).
- **Response:** Array of `NetworkProduct`:
  ```json
  [
    {
      "product_id": "quickmart-milk-001",
      "product_name": "Bio Whole Milk 500ml",
      "retailer": "QUICKMART",
      "normalized_name": "bio whole milk",
      "current_price_kes": 75.00,
      "nutriscore_grade": "B",
      "energy_kcal": 65.0,
      "sugars_g": 4.8,
      "sodium_mg": 44.0
    }
  ]
  ```

### 6.2 Real-Time Price Resolution (`GET /api/v1/products/{id}/price`)
- **Parameters:** `id` (path string), `retailer` (query string).
- **Response:** `LivePriceResponse`:
  ```json
  {
    "product_id": "quickmart-milk-001",
    "price_kes": 75.00,
    "verified_at": "2026-11-20T10:00:00Z"
  }
  ```

---

## 7. Dietary Profile Token (DPT) Cryptographic Schema

Implemented in `src/shared/dpt.ts` and `src/shared/commercial-catalogue.ts` (`ADR-010`).

### 7.1 DPT Payload Structure
```typescript
interface DptPayload {
  iss: string;                // Issuer URI (e.g., "https://cad.nutriscore.ke")
  aud: string;                // Audience ("nutriscore-commercial")
  jti: string;                // Token identifier
  iat: number;                // Issued timestamp
  exp: number;                // Expiration timestamp
  tnt: string;                // Tenant UUID
  shp: string;                // Ephemeral shopper alias
  cs: Record<string, number>; // Allowlisted coarse constraints
  pol: number;                // Policy version integer
  cnf: { jkt: string };       // DPoP thumbprint binding
}
```

### 7.2 Dimension Allowlist & Discrete Banding
- **Permitted Network Keys (`ALLOWLISTED_KEYS`):**
  * `sugars_g_100g_max`
  * `carbs_g_100g_max`
  * `sodium_mg_100g_max`
  * `satfat_g_100g_max`
  * `energy_kcal_100g_max`
  * `fibre_g_100g_min`
- **Device-Only Keys (`DEVICE_ONLY_KEYS`):** `protein_g_100g_max`, `potassium_mg_100g_max`, `phosphorus_mg_100g_max`.
- **Discrete Step-Up Bands (`BANDS`):**
  * `sugars_g_100g_max`: `[5, 10, 15, 22.5, 30]`
  * `sodium_mg_100g_max`: `[120, 300, 600, 900, 1500]`
  * `satfat_g_100g_max`: `[1.5, 5, 10, 15]`

---

## 8. Decommissioned Legacy Interfaces

Under **ADR-001**, all Supabase-hosted endpoints have been decommissioned:
- `https://*.supabase.co/functions/v1/entitlement` (Removed)
- `https://*.supabase.co/functions/v1/payment-status` (Removed)
- `https://*.supabase.co/functions/v1/mpesa-*` (Removed)
- Direct client-side OAuth bypass (Removed)
