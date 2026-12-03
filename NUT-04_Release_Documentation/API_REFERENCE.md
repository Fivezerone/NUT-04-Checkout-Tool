# API and Technical Reference

This document provides the complete, authoritative specification for all programmatic interfaces across the NUT-04 NutriScore Kenya platform: Chrome Extension runtime messaging, the Node.js API microservice, PostgREST database endpoints, Keycloak OIDC authentication, retailer adapter schemas, Android mobile service contracts, and Dietary Profile Token (DPT) cryptography.

---

## Contents

1. [Architecture & Protocol Topology](#1-architecture--protocol-topology)
2. [Extension Runtime Message Contract](#2-extension-runtime-message-contract)
3. [Node.js API Microservice Endpoints](#3-nodejs-api-microservice-endpoints)
4. [PostgREST Database REST API](#4-postgrest-database-rest-api)
5. [Keycloak OIDC Authentication Contract](#5-keycloak-oidc-authentication-contract)
6. [Android Mobile API Service Contract](#6-android-mobile-api-service-contract)
7. [Dietary Profile Token (DPT) Cryptographic Schema](#7-dietary-profile-token-dpt-cryptographic-schema)
8. [Retailer Adapter Specification Schema](#8-retailer-adapter-specification-schema)
9. [Decommissioned Interfaces](#9-decommissioned-interfaces)

---

## 1. Architecture & Protocol Topology

All client requests enter through the **Caddy 2.9.1 Reverse Proxy** on ports `8080` (HTTP) or `8443` (TLS):

```mermaid
flowchart LR
    Client["Client (Chrome / Android / CAD)"]
    Proxy["Caddy Gateway (:8080 / :8443)"]
    NodeAPI["Node.js API (:4000)"]
    PostgREST["PostgREST (:3000)"]
    Keycloak["Keycloak (:8080)"]

    Client --> Proxy
    Proxy -->|"/v1/*" or "/api/v1/*"| NodeAPI
    Proxy -->|"/api/*"| PostgREST
    Proxy -->|"/auth/*"| Keycloak
```

| Path Prefix | Target Upstream | Primary Function |
| :--- | :--- | :--- |
| `/v1/*`, `/api/v1/*` | `api:4000` | Telemetry ingestion, consent registration, BFF session management, SSE streams. |
| `/api/*` | `postgrest:3000` | Direct PostgreSQL REST queries enforcing Row Level Security (RLS). |
| `/auth/*` | `keycloak:8080` | Keycloak realm management, OIDC token issuance, and user session validation. |
| `/cad/*` | `cad:8080` | Static asset hosting for the Clinic Admin Dashboard. |

---

## 2. Extension Runtime Message Contract

Communication between Content Scripts, Extension UI surfaces (Popup, Sidepanel, Dashboard), and the Background Service Worker (`src/extension/background.js`) uses `chrome.runtime.sendMessage` and `chrome.tabs.sendMessage`.

### 2.1 Service Worker Message Handlers

| Action String | Initiator | Request Payload Structure | Response Payload Structure | Description & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `CHECK_PRODUCT_SCORE` | Content Script | `{ retailer: string, payload: ProductPayload }` | `{ status: "SUCCESS", data: ScoredProduct }` or `{ status: "NOT_FOUND", data: {...}, error: string }` | Matches product in `NutriScoreDB`, calculates FSA-NPS 2023 grade, evaluates health risks, and caches price. |
| `CHECK_PRODUCT_SCORES_BATCH` | Content Script | `{ retailer: string, payloads: ProductPayload[] }` | `{ status: "SUCCESS", results: BatchResult[] }` or `{ status: "ERROR", error: string }` | Batch scores up to 64 items (`MAX_BATCH_ITEMS = 64`). Prevents lock contention with sequential IDB transactions. |
| `LOG_CART_ADD` | Content Script | `{ payload: CartItemPayload }` | None (Asynchronous) | Resolves product match, logs snapshot row to `NutriScoreDB.logCartEvent`, and broadcasts `CART_UPDATED`. |
| `SYNC_CART_STATE` | Content Script | `{ payload: { retailer: string, capturedAt: number, items: CartItemPayload[] } }` | `{ status: "SUCCESS" \| "STALE" \| "ERROR" }` | Replaces active cart snapshot. Discards messages older than high-water mark (`capturedAt`). Schedules safety-net alarm `retry-cart-sync`. |
| `REMOVE_CART_ITEM` | Content Script | `{ payload: { retailer: string, productId: string } }` | None (Asynchronous) | Deletes item from `NutriScoreDB.removeCartItem` and broadcasts `CART_UPDATED`. |
| `CART_CLEARED` | Content Script | `{ retailer: string }` | None (Asynchronous) | Purges retailer cart items from IndexedDB and broadcasts `CART_UPDATED`. |
| `ORDER_PLACED` | Content Script | `{ retailer: string }` | None (Asynchronous) | Marks active cart items as purchased in IndexedDB and broadcasts `CART_UPDATED`. |
| `OPEN_SIDE_PANEL_SWAPS`| Content Script | `{ payload: object }` | None | Calls `chrome.sidePanel.open` with sender tab ID and dispatches `FOCUS_SWAP_CANDIDATES` to the panel. |
| `CHECK_TIER` | UI / Content | `{ userId?: string }` | `{ tier: "basic" \| "premium" }` | Returns active entitlement tier from stored OIDC session or memoized token. |
| `REFRESH_ENTITLEMENT` | UI | None | `{ tier: "basic" \| "premium" }` | Invalidates 30-second tier memo and refreshes entitlement from `NutriEntitlement`. |

### 2.2 Product Payload Schemas

#### Product Evaluation Request (`ProductPayload`)
```typescript
interface ProductPayload {
  product_name: string;
  retailer_product_id: string | null;
  price: number | null;
  url: string | null;
  name_hash: string | null;
}
```

#### Scored Product Response (`ScoredProduct`)
```typescript
interface ScoredProduct {
  productId: string;
  product_name: string;
  retailer: "NAIVAS" | "CARREFOUR" | "QUICKMART";
  nutriscore_grade: "A" | "B" | "C" | "D" | "E" | "UNKNOWN";
  scoringStatus: "computed" | "insufficient_data" | "not_attempted";
  plausibleFields: string[];
  score: number;
  fsaCategory: "GENERAL_FOOD" | "BEVERAGE" | "ADDED_FAT" | "CHEESE" | "RED_MEAT";
  displayCategory: string;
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
  diseaseAssessment: Record<string, unknown>;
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

Implemented in `services/api/src/server.mjs`. Hosts telemetry, consent, session management, and server-sent events.

### 3.1 Health & Metrics Probes
- `GET /health` or `GET /v1/health`
  - Returns `200 OK`: `{"status": "ok", "service": "nutriscore-api", "timestamp": "...", "uptime": 123.45}`.
- `GET /v1/metrics`
  - Returns `200 OK`: Process memory, RED metrics, and bronze/shadow event counters.

### 3.2 Telemetry Ingestion (`POST /v1/telemetry/batch`)
Receives privacy-preserving, batched telemetry envelopes from extensions and mobile clients.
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
        "category_hash": "a1b2c3d4",
        "grade": "B",
        "retailer": "NAIVAS"
      }
    ]
  }
  ```
- **Response:** `200 OK`: `{"status": "accepted", "processed_count": 1, "errors": []}`.
- **Constraints:** Enforces strict idempotency checking using `telemetry_batch_idempotency`. Drops payloads containing unallowlisted PII fields.

### 3.3 Consent Registration (`POST /v1/consent`)
Registers patient research consent or telemetry preferences.
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <JWT>`
- **Request Body:**
  ```json
  {
    "subject_id": "usr-test-subject-01",
    "consent_type": "dietary_analytics",
    "granted": true,
    "version": "2026-11-v1"
  }
  ```
- **Response:** `201 Created`: `{"status": "recorded", "consent_id": "cns-01JDJ5"}`.

### 3.4 Real-Time Stream Events (`GET /v1/stream/events`)
Server-Sent Events (SSE) endpoint for live administrative and price updates.
- **Headers:** `Accept: text/event-stream`
- **Output:** Continuous event stream formatted as `data: {"type": "price_update", "sku_id": "...", "price_kes": 245.0}\n\n`.

---

## 4. PostgREST Database REST API

PostgREST maps the PostgreSQL database directly to REST endpoints under `/api/*`. All multi-tenant endpoints enforce Row Level Security (`FORCE ROW LEVEL SECURITY`) checking `app_private.claims()->>'tenant_id'`.

### 4.1 Product Catalog Endpoints
- `GET /api/catalog_products`
  - Query Parameters: `retailer=eq.NAIVAS`, `select=product_id,product_name,nutriscore_grade,current_price_kes`.
  - Headers: `Authorization: Bearer <JWT>` (or anonymous key if public catalog enabled).
- `GET /api/catalog_releases`
  - Retrieves signed catalog release manifests.
  - Query Parameters: `is_current=eq.true&select=version,manifest_hash,signature,created_at`.

### 4.2 Multi-Tenant Clinical Records
- `GET /api/clinical_records`
  - Enforces tenant isolation. Requests from Tenant A cannot observe rows owned by Tenant B.
  - Query Parameters: `patient_ref=eq.patient-test-01`.
- `POST /api/clinical_records`
  - Inserts new clinical baseline record. Requires active clinician role (`svc_clinical`).

---

## 5. Keycloak OIDC Authentication Contract

Identity and authorization are managed by **Keycloak 26.2.5** under realm `nutriscore` (`infra/keycloak-realm.json`).

### 5.1 OIDC Endpoints
- **OpenID Discovery:** `GET /auth/realms/nutriscore/.well-known/openid-configuration`
- **Token Endpoint:** `POST /auth/realms/nutriscore/protocol/openid-connect/token`
  - Supported Grants: `authorization_code` (with PKCE `code_verifier`), `refresh_token`.
- **UserInfo Endpoint:** `GET /auth/realms/nutriscore/protocol/openid-connect/userinfo`
  - Headers: `Authorization: Bearer <access_token>`

### 5.2 Canonical JWT Claims Schema (`src/shared/claims.ts`)
```json
{
  "iss": "https://auth.nutriscore.ke/auth/realms/nutriscore",
  "sub": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "aud": "nutriscore-extension",
  "exp": 1732150000,
  "iat": 1732146400,
  "tenant_id": "tenant-nairobi-central",
  "roles": ["clinician", "cad_operator"],
  "professional_reg": "KMPDC-VERIFIED"
}
```

---

## 6. Android Mobile API Service Contract

Defined in `:core:network` (`ke.co.nutriscore.core.network.api.NutriScoreApiService`).

### 6.1 Product Omni-Search (`GET /api/v1/products/search`)
- **Query Parameters:**
  * `query` (string, required): Search term (e.g., `"flour"`).
  * `retailer` (string, optional): `"NAIVAS"`, `"CARREFOUR"`, or `"QUICKMART"`.
  * `category` (string, optional): KFCT category code.
  * `limit` (int, default: 50).
- **Response:** `200 OK` with JSON array of `NetworkProduct`:
  ```json
  [
    {
      "product_id": "naivas-unga-001",
      "product_name": "Unga wa Dola Maize Meal 2kg",
      "retailer": "NAIVAS",
      "normalized_name": "unga wa dola maize meal",
      "current_price_kes": 185.00,
      "nutriscore_grade": "A",
      "energy_kcal": 345.0,
      "sugars_g": 1.2,
      "sodium_mg": 15.0
    }
  ]
  ```

### 6.2 Live Price Resolution (`GET /api/v1/products/{id}/price`)
- **Path Parameter:** `id` (product identifier).
- **Query Parameter:** `retailer` (retailer code).
- **Response:** `200 OK`: `{"product_id": "naivas-001", "price_kes": 185.00, "verified_at": "2026-11-20T10:00:00Z"}`.

---

## 7. Dietary Profile Token (DPT) Cryptographic Schema

Implemented in `src/shared/dpt.ts` and `src/shared/commercial-catalogue.ts` (`ADR-010`).

### 7.1 DPT Payload Structure
```typescript
interface DptPayload {
  iss: string;                // Issuer URI (e.g., "https://cad.nutriscore.ke")
  aud: string;                // Audience (e.g., "nutriscore-commercial")
  jti: string;                // Unique token identifier
  iat: number;                // Issued-at Unix timestamp
  exp: number;                // Expiration Unix timestamp
  tnt: string;                // Tenant UUID
  shp: string;                // Ephemeral shopper alias (HMAC or CSPRNG)
  cs: Record<string, number>; // Allowlisted coarse constraints
  pol: number;                // Policy version integer (e.g., 1)
  cnf: { jkt: string };       // DPoP JWK thumbprint binding
}
```

### 7.2 Strict Nutrient Allowlist (`ALLOWLISTED_KEYS`)
To guarantee patient privacy, tokens may contain **ONLY** these 6 dimensionless numeric constraints:
1. `sugars_g_100g_max`
2. `carbs_g_100g_max`
3. `sodium_mg_100g_max`
4. `satfat_g_100g_max`
5. `energy_kcal_100g_max`
6. `fibre_g_100g_min`

### 7.3 Device-Only Keys (`DEVICE_ONLY_KEYS`)
These sensitive renal dimensions are never shared across network tokens and reside strictly on-device:
1. `protein_g_100g_max`
2. `potassium_mg_100g_max`
3. `phosphorus_mg_100g_max`

### 7.4 Standardized Step-Up Banding (`BANDS`)
Values are rounded up to the nearest standard discrete threshold to prevent attribute inference attacks:
- `sugars_g_100g_max`: `[5, 10, 15, 22.5, 30]`
- `carbs_g_100g_max`: `[10, 20, 30, 50, 75]`
- `sodium_mg_100g_max`: `[120, 300, 600, 900, 1500]`
- `satfat_g_100g_max`: `[1.5, 5, 10, 15]`
- `energy_kcal_100g_max`: `[100, 200, 350, 500]`
- `fibre_g_100g_min`: `[3, 6, 10]`

---

## 8. Retailer Adapter Specification Schema

Declarative JSON specifications loaded by `src/extension/adapters/registry.js`.

```json
{
  "retailer": "QUICKMART",
  "specVersion": "1.0.0",
  "minExtVersion": "0.0.1",
  "killSwitch": false,
  "hostSuffixes": ["quickmart.co.ke"],
  "allowPaths": ["/", "/products", "/category", "/cart", "/checkout"],
  "excludePaths": ["/account", "/login", "/checkout/payment"],
  "card": [".product", ".products-item", ".product-card", "[data-selprod-id]"],
  "id": [
    { "attr": "data-selprod-id" },
    { "attr": "data-product-id" },
    { "selector": "input[name='selprod_id']", "attr": "value" },
    { "hrefRegex": "/products/view/([0-9]+)" }
  ],
  "name": [".products-title", ".product-title", "h2", "h3", "a[title]"],
  "price": {
    "selector": ".products-price-new, .products-price, .product-price, .price"
  }
}
```

---

## 9. Decommissioned Interfaces

Under **ADR-001**, the following legacy interfaces were decommissioned and must never be called:
- Supabase Edge Functions: `https://*.supabase.co/functions/v1/*` (`entitlement`, `payment-status`, `mpesa-*`).
- Supabase REST: direct PostgREST querying via `@supabase/supabase-js`.
- Legacy consumer payment endpoints: Daraja STK Push direct client webhooks.
