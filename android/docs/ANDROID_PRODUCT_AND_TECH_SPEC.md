# NutriScore Kenya (`NUT-04`) — Android Product & Technical Specification

> **Document Scope:** Architectural & product translation of the `NUT-04` Chrome Extension (`Manifest V3`) into a standalone native Android application.  
> **Companion Documents:** [`android/MOBILE_ARCHITECTURE_PLAN.md`](../MOBILE_ARCHITECTURE_PLAN.md) · [`Docs/System documentation/07_Android_Architecture_Blueprint_NUT-04.md`](../../Docs/System%20documentation/07_Android_Architecture_Blueprint_NUT-04.md) · [`AGENTS.md`](../../AGENTS.md)

---

## 1. Core Theme, Users & Primary Workflow

### Problem Solved & Core Value Proposition
NutriScore Kenya (`NUT-04`) bridges clinical preventative nutrition and everyday retail grocery shopping across Kenya's major supermarket chains (**Naivas**, **Carrefour Kenya**, and **Quickmart**):

- **Objective Nutritional Grading:** Computes **FSA-NPS 2023** scores and letter grades (`A`–`E`) per 100g/100ml across five category algorithms (`GENERAL_FOOD`, `BEVERAGE`, `ADDED_FAT`, `CHEESE`, `RED_MEAT`) ([`src/extension/engine/fsa-nps.js`](../../src/extension/engine/fsa-nps.js)).
- **Clinical Guardrails Without Diagnosis Leakage:** Evaluates products locally against numerical dietary ceilings prescribed by clinicians or baseline chronic-condition profiles (**Diabetes**, **Hypertension**, **Kidney/Renal**, **Obesity**, or **General Wellness**) via signed **Dietary Profile Tokens (DPT)** containing zero diagnosis strings or patient PII ([`src/shared/dpt.ts`](../../src/shared/dpt.ts), [`src/extension/health-modes.js`](../../src/extension/health-modes.js)).
- **Fail-Closed Swaps & Privacy:** Never recommends unverified swap candidates (`review_state` must be `VERIFIED` or `HIGH_CONFIDENCE` in [`src/shared/commercial-catalogue.ts`](../../src/shared/commercial-catalogue.ts)), never defaults unscored products to `C`, and enforces a strict **90-day (3-calendar-month)** device storage ceiling ([`src/extension/background.js`](../../src/extension/background.js)).

### Target Users
Grounded in [`Docs/System documentation/NUT04_User_Personas_Evidence_Grounded.md`](../../Docs/System%20documentation/NUT04_User_Personas_Evidence_Grounded.md) and [`Docs/System documentation/01_PRD_NUT-04.md`](../../Docs/System%20documentation/01_PRD_NUT-04.md):

- **Consumer Shoppers & Patients (Primary Android App Users):**
  - *Mainstream / Primary Prevention Household Shoppers:* Seek fast `A`–`E` grades and 1-tap healthier swaps without slow checkouts or complex nutritional lectures.
  - *Chronic NCD Patients (Type 2 Diabetes, Hypertension, Renal, Weight Management):* Need real-time threshold advisories (e.g., sodium > 600 mg/100g, sugars > 10 g or 22.5 g/100g, potassium > 200 mg/100g) translated onto real Kenyan supermarket SKUs.
- **Clinical & Compliance Stakeholders (Remain on Desktop Web CAD):**
  - *Clinical Dieticians, Physicians & Compliance Leads (`writing_clinician`, `viewing_dietician`, `tenant_admin`, `compliance_auditor`):* Operate the separate web **Clinic Admin Dashboard (CAD)** ([`src/ui/src/cad/CadApp.tsx`](../../src/ui/src/cad/CadApp.tsx)) to prescribe targets, issue DPTs, and audit WORM logs—**not** ported to the shopper Android app.

### End-to-End User Journey & Daily Trigger Mapping
- **Current Desktop Extension Journey:**
  1. Shopper enrolls/consents (`ConsentGate` + clinic OIDC) and receives local DPT bounds.
  2. Shopper browses `naivas.online`, `carrefour.ke`, or `quickmart.co.ke`.
  3. Content script passively observes DOM product cards, batches lookups to the Service Worker, and injects Closed Shadow DOM `A`–`E` badges.
  4. Clicking a badge opens an inline flyout with per-100g nutrients and advisories; flagged additions can open a confirmation override dialog or the **Side Panel** for verified swaps and live basket grading; visiting `/checkout` or `/cart` surfaces a pre-checkout callout; order confirmation marks items purchased in IndexedDB and flushes consented telemetry.

- **Mapping Daily Moments to Mobile Behavior:**

| Moment in User's Day | Desktop Extension Trigger | Equivalent Android Trigger & Flow |
| :--- | :--- | :--- |
| **Walking a physical supermarket aisle** (>85% of Kenyan grocery transactions) | *Not supported* | **In-Store Optical Barcode Scanner (CameraX + ML Kit)** via app tab, Launcher Shortcut, or Quick Settings Tile -> instant `GradeBadge`, DPT advisory, and **distinct `VibrationEffect` haptic warning** on threshold breach. |
| **Browsing groceries on mobile Chrome or Naivas/Carrefour apps** | Passive `MutationObserver` DOM injection | **Android Share Sheet (`ACTION_SEND` `text/plain`)** + App Links -> `ShareReceiverActivity` parses URL/slug and opens `ProductQuickViewBottomSheet` (<150 ms from Room cache). |
| **Meal planning or comparing prices before a shop** | Visiting individual retailer tabs | **Unified Multi-Retailer Omni-Search** across Naivas, Carrefour, and Quickmart side-by-side with nutritional grade filtering and price comparison. |
| **At physical or mobile checkout** | `/checkout` floating callout + `sidePanel` | **Smart Basket Hub (`:feature:cart`)** showing aggregate basket grade (`A`–`E`), nutrient accumulators, verified category swaps, and cross-store basket optimization. |
| **Post-shop or clinic follow-up review** | Opening `dashboard.html` | **Offline Analytics & Care Plan Tabs + Home Screen Widget** (`today`, `week`, `month`, `3months` adherence trends and QR/deep-link DPT updates). |

---

## 2. Current Extension Architecture (Manifest V3 / Codebase)

### UI Surfaces
Defined across [`src/extension/manifest.json`](../../src/extension/manifest.json), [`vite.extension.config.ts`](../../vite.extension.config.ts), and [`scripts/check-budget.mjs`](../../scripts/check-budget.mjs):

1. **Popup ([`popup.tsx`](../../src/ui/src/popup.tsx), [`Popup.tsx`](../../src/ui/src/app/components/Popup.tsx)) — Budget <= 40 KB gz:** 360×460px quick-status surface. Queries the active tab via `chrome.tabs.sendMessage(..., 'GET_PAGE_STATS')`, toggles per-retailer temporary pause (`1 hour` / `today`) and resume, displays active Health Mode chip, live basket grade/item count from `chrome.storage.session`, Side Panel launcher, and Dashboard/Auth/Consent CTA.
2. **Side Panel ([`sidepanel.tsx`](../../src/ui/src/sidepanel.tsx)) — Budget <= 60 KB gz:** Persistent companion reading `current_basket` and `basket_grade` from `chrome.storage.session`. Supports manual cart refresh (`SYNC_CART_NOW`), per-item warning chips, verified-only `SwapCandidate` cards (`reviewStateVerified === true` and grade `A`/`B`), and `FOCUS_SWAP_CANDIDATES` item highlighting.
3. **Shopper Dashboard ([`dashboard.tsx`](../../src/ui/src/dashboard.tsx), [`ShopperShell.tsx`](../../src/ui/src/app/components/ShopperShell.tsx)) — Budget <= 70 KB gz:** Full-tab Preact SPA gated by clinic enrollment/suspension checks and `ConsentGate` ([`ConsentGate.tsx`](../../src/ui/src/app/components/ConsentGate.tsx)). Provides 4 hash routes:
   - `#/overview`: KPI cards, Sodium/Sugar/SatFat `TargetMeter`s, interactive `DonutChart`, `LineTrend`, `StackedHBarChart` (KES spend by category), recent purchases—strictly scoped to `today`, `week`, `month`, `3months` and filterable by retailer.
   - `#/history` ([`ShopperHistoryPanel.tsx`](../../src/ui/src/app/components/ShopperHistoryPanel.tsx)): Searchable, sortable 90-day purchase ledger table with per-row and full deletion.
   - `#/care` ([`ShopperAccountTabs.tsx`](../../src/ui/src/app/components/ShopperAccountTabs.tsx)): Read-only DPT threshold bounds, clinic name, theme toggle, English/Kiswahili (`en`/`sw`) language selector, legal notices.
   - `#/privacy` ([`PatientTransparencyPanel.tsx`](../../src/ui/src/app/components/PatientTransparencyPanel.tsx)): 90-day retention status, Kenya DPA s.40 full device erasure (`DELETE` phrase confirmation), bilingual C1–C4 purpose consent toggles (`1-Tap Revoke`), telemetry viewer, and Data Subject Request (`access`/`erasure`/`portability`) triggers.
4. **Options Page ([`options.tsx`](../../src/ui/src/options.tsx)):** Retired; immediately redirects via `window.location.replace` to `dashboard.html#/care`.
5. **Injected DOM Overlays ([`shared-ui.js`](../../src/extension/adapters/shared-ui.js)):** Closed Shadow DOM (`mode: "closed"` via `ns.ui.closed_shadow`) roots (`nutriscore-isolated-root`, `#nutriscore-global-portal-host`) styled with `portal-tokens.css` and `inter-variable.woff2`:
   - Inline Nutri-Score `A`–`E` badges on PLP cards, PDP buy boxes, and cart rows.
   - Accessible popover flyouts (`role="dialog"`, focus-trapped, scroll-repositioned) showing per-100g/100ml nutrients, provenance tier (`direct_label`, `kfct2018_database`, `category_reference`, etc.), DPT advisories, and "Compare Better Swaps in Side Panel" CTA.
   - Store-paused floating pill (`#nutriscore-store-paused-pill`), Pre-Checkout Health Review callout (`#nutriscore-checkout-callout`), and `showConfirmOverrideDialog` (captures `reason_class` + `override_code` such as `household_member` or `clinician_agreed`).
6. *(Separate Web App)* **Clinic Admin Dashboard ([`CadApp.tsx`](../../src/ui/src/cad/CadApp.tsx)) — Budget <= 110 KB gz:** Served separately via Caddy `/cad/*` -> Nginx, not bundled into the shopper extension.

### Background & Execution Model
Implemented in [`src/extension/background.js`](../../src/extension/background.js):
- **Ephemeral MV3 Service Worker:** Imports `obs/obs.js`, `flags.js`, `config.js`, `secure-token-store.js`, `db.js` (compiled from `db.ts` + vendored `idb@8.0.3`), `catalog-sync.js`, and `health-modes.js`.
- **Lifecycle Hooks:** `onInstalled` removes legacy pre-cutover keys and runs retention purge; `onStartup` runs retention purge.
- **Periodic & One-Shot `chrome.alarms`:**
  - `flags-refresh` (every **5 min**): Polls signed feature-flag manifest (`NutriFlags.refreshFlags`).
  - `telemetry-flush` (every **15 min**): Flushes queued telemetry envelopes.
  - `cache-eviction` (every **24 h**): Evicts stale cached entries.
  - `ledger-retention` (every **24 h**): Purges `shopping_ledger` rows older than 3 calendar months (`computeRetentionCutoff`).
  - `retry-cart-sync` (**30 s** one-shot): Retries failed cart snapshot persistence.
- **Message Handlers (`chrome.runtime.onMessage`):** `CHECK_PRODUCT_SCORE`, `CHECK_PRODUCT_SCORES_BATCH` (`MAX_BATCH_ITEMS = 64`), `LOG_CART_ADD`, `SYNC_CART_STATE` (rejects out-of-order snapshots via `_lastCartAt`), `REMOVE_CART_ITEM`, `CART_CLEARED`, `ORDER_PLACED`, `SYNC_CART_NOW`, `OPEN_SIDE_PANEL_SWAPS`, and `C2_REVOKED` / `token_revoked` (wipes telemetry queue and encrypted DPT/keys).

### Content Scripts & Browser APIs
- **Manifest Permissions ([`manifest.json`](../../src/extension/manifest.json), [`manifest-permissions.lock.json`](../../compliance/manifest-permissions.lock.json)):** Only `["alarms", "storage", "scripting", "sidePanel"]`. Permissions `tabs`, `history`, `webRequest`, `cookies`, `clipboardRead`, `clipboardWrite`, and `<all_urls>` are explicitly forbidden.
  - *Implementation vs. ADR Discrepancy:* [`Docs/adr/003-oidc-extension-signin.md`](../../Docs/adr/003-oidc-extension-signin.md) specifies `"identity"` (`chrome.identity.launchWebAuthFlow`) and `chrome.storage.session` for JWTs, but `"identity"` is not currently in `manifest.json` and `storage.ts`/`background.js` still read `nutri_oidc_session` from `chrome.storage.local`.
- **Host Scope:** Strict `host_permissions` and `content_scripts` matches for `*.naivas.online`, `*.naivas.co.ke`, `*.carrefour.ke`, `*.carrefourkenya.com`, `*.quickmart.co.ke` with `exclude_matches` blocking `/checkout/payment`, `/account`, `/login`, and `/mpesa`/`/card`/`/wallet` route guards in `content.js`.
- **DOM Pipeline ([`content.js`](../../src/extension/content.js), [`scanner.js`](../../src/extension/scanner.js), [`adapter-core.js`](../../src/extension/adapters/adapter-core.js)):**
  - `NutriScanner` combines `MutationObserver` (subtree-scoped), `IntersectionObserver` (`400px 0px` rootMargin), `requestIdleCallback` (`16 ms` frame budget slicing), micro-batching (`10` items / `30 ms` flush, max `2` in-flight RPCs, `1500 ms` deadline), and `NutriCircuitBreaker` (5 failures in 10s -> 15s open).
  - SPA navigation detection via `popstate`, `hashchange`, `Navigation` API, and a `300 ms` `location.href` polling fallback.
  - Multi-tier DOM extraction (JSON-LD/Microdata -> `data-*` attributes -> declarative CSS selectors in `specs/*.json` with ReDoS-guarded regexes and price-quarantine checks), plus DOM/retailer-API cart scraping (e.g., Magento/Livewire on Naivas) and order confirmation detection.

### State & Local Persistence
- **Primary IndexedDB (`nut04-nutriscore`, `DB_VERSION = 19`, [`src/ui/src/app/lib/db/shared.ts`](../../src/ui/src/app/lib/db/shared.ts)):**
  - *Catalog & Lookup:* `naivasProducts`, `carrefourProducts`, `quickmartProducts` (indexed by `by-url`, `by-name`), `nme_index` (O(1) NME v2 lookup), `catalog_staging`, `catalog_hashes`, `dataset_metadata` (`_catalog` sync cursor/version), `product_cache`, `price_cache`.
  - *Clinical/Premium:* `premium_assessments`, `premium_staging` (atomic hash-verified swap).
  - *Ledger & Sync:* `shopping_ledger` (indexes `by-addedAt`, `by-retailer-product-status`, `by-status`, `by_episode`, `by_seq`), `pending_cart_syncs`, `user_settings`.
  - *Telemetry ([`telemetry.ts`](../../src/ui/src/app/lib/db/telemetry.ts)):* `telemetry_queue` (`by_status`, `by_seq`), capped at `1,000` events / `2 MB`, with `7-day` dead-letter pruning.
- **Keystore IndexedDB (`nutriscore-secure-keystore`, [`secure-token-store.js`](../../src/extension/secure-token-store.js)):** Non-extractable WebCrypto `AES-256-GCM` wrapping key (`dpt-aes-gcm-v1`) and per-install `ECDSA P-256` signing keypair (`install-ecdsa-v1`) for telemetry tamper/replay protection.
- **`chrome.storage.local`:** `nutri_oidc_session`, `nutri_encrypted_dpt_v1` (AES-GCM ciphertext), `active_dpt_bounds`, `nutri_entitlement`, `nutri_time_guard` (clock-rollback high-water mark), `nutri_flag_manifest`, `nutri_install_id`, `ns_client_seq`, `paused_<retailer>`, `paused_all`, `onboarding_completed`, `patient_consent_accepted`, `telemetry_consent_c2_active`, `preferred_language`, `uiTheme`/`theme_mode`, `user_account`, `user_preferences`.
- **`chrome.storage.session`:** Ephemeral `current_basket`, `basket_grade`, `basket_alert_count`.
- **Caching & Integrity Strategy:** Three-tier in-memory/IDB resolution (SW `BoundedLru` 512 evals / 256 products -> IDB `nme_index`/retailer stores); signed `catalog_releases` manifest verified with pinned **ECDSA P-256** keys + anti-rollback `release_seq` + per-row SHA-256 + aggregate `catalog_hash_v2` verification before atomic staging commit ([`catalog-sync.js`](../../src/extension/catalog-sync.js)); signed **Ed25519** feature flag manifest with FNV-1a cohort bucketing and fail-static error handling ([`flags.js`](../../src/extension/flags.js)).

---

## 3. Feature Triage & Android-Native Reimagination

| Bucket | Feature / Module | Source Reference | Android Decision & Intent Preservation |
| :--- | :--- | :--- | :--- |
| **Keep (Core)** | **FSA-NPS 2023 Scoring & Context Validation** | `fsa-nps.js`, `evaluate.js`, `context-engine.js` | Port directly to pure Kotlin in `:core:model` (zero Android framework dependencies) covering all 5 FSA category variants, plausibility checks, and `1 g salt = 400 mg sodium` normalization. |
| **Keep (Core)** | **DPT Verification & Threshold Advisories** | `dpt.ts`, `background.js`, `health-modes.js` | Port `ALLOWLISTED_KEYS`, `DEVICE_ONLY_KEYS`, conservative banding, Ed25519 signature verification, and plain-language advisories with zero diagnosis strings. |
| **Keep (Core)** | **Fail-Closed Swaps & UNKNOWN Grade Guard** | `commercial-catalogue.ts`, `sidepanel.tsx` | Keep strict `review_state >= VERIFIED` gate for swaps and `UNKNOWN` fail-closed grade rendering (never default missing data to `C`). |
| **Keep (Core)** | **90-Day Local Ledger & Analytics** | `ShopperShell.tsx`, `cart.ts`, `ADR-005` | Store purchase/basket history in Room SQLite; restrict UI timeframes to `today`, `week`, `month`, `3months`; enforce daily purge >90 days. |
| **Keep (Core)** | **Signed Catalog Sync, Feature Flags & Telemetry Queue** | `catalog-sync.js`, `flags.js`, `telemetry.ts` | Port manifest signature verification (ECDSA P-256 / Ed25519), anti-rollback sequences, `nutriscore.telemetry/1.1` ULID queue (1,000 events / 2 MB cap), and C1–C4 bilingual (`en`/`sw`) consent + DSR erasure. |
| **Keep (Core)** | **WCAG 2.2 AA Grade A–E Design Tokens** | `grade-colors.js`, `tokens/*.json` | Map directly to Jetpack Compose `ColorScheme` and `GradeBadge` composables in `:core:designsystem`. |
| **Drop (Browser-Only)** | **DOM Scrapers & Declarative CSS Selectors** | `content.js`, `scanner.js`, `specs/*.json`, `naivas.js` | **Discard.** Android cannot inject scripts into mobile Chrome or 3rd-party retailer apps; CSS selectors and Livewire/Magento hooks are meaningless on native. |
| **Drop (Browser-Only)** | **Closed Shadow DOM Overlays & Callouts** | `shared-ui.js` | **Discard.** Replaced by native Compose `GradeBadge`, `ModalBottomSheet`, and `AlertDialog`. |
| **Drop (Browser-Only)** | **Popup, Side Panel & Options Redirect** | `popup.tsx`, `sidepanel.tsx`, `options.tsx` | **Discard** browser window chrome and per-site "pause monitoring" pills (unnecessary when scanning is user-initiated). |
| **Drop (Browser-Only)** | **MV3 Service Worker Wake-Gate Workarounds** | `background.js`, `sw-wakes.md` | **Discard.** Android uses a persistent process during active sessions and `WorkManager` for deferred background tasks. |
| **Drop (Desktop-Only)** | **Clinic Admin Dashboard (CAD)** | `src/ui/src/cad/*` | **Discard from consumer APK.** Clinicians remain on the web CAD portal (`/cad/*`). |
| **Replace / Reimagine** | **Passive Page Scanning** -> **Android Share Sheet (`ACTION_SEND`) + App Links** | `content.js` -> `ShareReceiverActivity` | Preserves online e-commerce grading intent when browsing in Chrome mobile or retailer apps: tapping *Share* on any Naivas/Carrefour/Quickmart URL opens a translucent `ModalBottomSheet` in <150 ms without Play-banned `AccessibilityService` scraping. |
| **Replace / Reimagine** | **Web-Only Browsing** -> **CameraX + ML Kit Optical Barcode Scanner + Haptics** | *New mobile primitive* (`:feature:scanner`) | Extends the core checkout goal into physical aisles: continuous on-device EAN-13/UPC-A scanning with floating grade pills and `VibrationEffect` clinical alerts when sodium/sugar limits are exceeded. |
| **Replace / Reimagine** | **Single-Tab Store View** -> **Unified Multi-Retailer Omni-Search & Smart Basket Arbitrage** | `sidepanel.tsx` -> `:feature:search`, `:feature:cart` | Instead of checking one supermarket tab at a time, shoppers search once across Naivas, Carrefour, and Quickmart and compare whole-basket NutriScore + KES cost. |
| **Replace / Reimagine** | **Extension Popup Glance** -> **Glance Home Screen Widget, App Shortcuts & Quick Settings Tile** | `popup.tsx` | Preserves 1-tap glanceability: Home Widget displays active basket grade/advisories; Launcher long-press & Quick Settings Tile launch the barcode scanner directly in-aisle. |
| **Replace / Reimagine** | **`chrome.alarms`** -> **`WorkManager` Constrained Periodic Jobs** | `background.js` | Schedules catalog delta sync, flag refresh, telemetry flush, and daily 90-day Room purge with `NetworkType.CONNECTED` and battery-aware constraints. |
| **Replace / Reimagine** | **WebCrypto IDB Keystore & `chrome.storage`** -> **Android Keystore (TEE/StrongBox) + Encrypted DataStore/Tink** | `secure-token-store.js`, `storage.ts` | Hardware-backed storage for DPT, OIDC refresh tokens, and per-install ECDSA P-256 telemetry keys, paired with `BiometricPrompt` / Credential Manager for privacy-sensitive actions (consent/erasure/profile view). |
| **Replace / Reimagine** | **Manual Account/Config** -> **QR / Deep Link Clinic DPT Pairing** | `ShopperAccountTabs.tsx` | Patients scan a clinic-generated QR code from CAD or open an App Link to bind their Keycloak OIDC + DPoP-bound DPT cleanly on mobile. |

> **Formal Rejection of `AccessibilityService` Scraping:** Using `AccessibilityService` to read third-party retailer app UI trees violates Google Play Accessibility policies (risking suspension), drains battery on budget Android phones, and breaks on every retailer app update.

---

## 4. Backend, Auth & Cross-Platform Sync

### Authentication & Cross-Platform Sync Strategy
- **Identity Provider:** **Keycloak 26.2.5** (`realm: nutriscore`) enforcing **OIDC Authorization Code + PKCE (`S256`)** with public clients (`directAccessGrantsEnabled: false`, `AccessTokenLifespan: 300s`, single-use refresh token rotation `refreshTokenMaxReuse: 0`, TOTP MFA) ([`infra/keycloak-realm.json`](../../infra/keycloak-realm.json), [`src/shared/auth-provider.ts`](../../src/shared/auth-provider.ts)).
- **Android Implementation:** Use **AppAuth-Android** via Chrome Custom Tabs (never embedded `WebView`) with PKCE `S256`, hardware-backed token storage, and `BiometricPrompt` / Credential Manager re-lock.
- **Cross-Platform Sync Boundary (Privacy-First):**
  - *Synced across Chrome Extension & Android via backend:* User identity & tenant membership (`iam`/`tenant_members`), C1–C4 consent state (`/bff/consent/*`), active clinical dietary constraints (each device mints its own **DPoP-bound DPT** keyed by its own hardware/WebCrypto `cnf.jkt` thumbprint), and signed global catalog releases / feature flags.
  - *NOT synced raw across devices:* Local `shopping_ledger` / Room `cart_items` stay strictly device-local under `ADR-005` 90-day retention. Only de-identified, C2-consented telemetry events flow upward via `/v1/telemetry/batch`.

### Backend Endpoints, Protocols & Rate Limits
Routed behind **Caddy 2.9.1** (`:8080` dev / `:8443` internal TLS) ([`infra/caddy/Caddyfile`](../../infra/caddy/Caddyfile), [`services/api/src/server.mjs`](../../services/api/src/server.mjs), [`services/api/src/bff/router.mjs`](../../services/api/src/bff/router.mjs)):

- **Protocols:** REST/JSON over HTTPS, OIDC/OAuth2 + PKCE, and `DPoP` (`Authorization: DPoP <dpt>` + `DPoP` proof header). Server-Sent Events (`GET /v1/events`) serve CAD; **no GraphQL or WebSockets**.
- **Active Consumer-Facing Endpoints:**
  - `GET /v1/config/public`: Dynamic discovery of `oidc_issuer`, `oidc_client_id`, `api_url`, `realm`.
  - `GET /api/catalog_releases`, `GET /api/catalog_products`, `GET /api/catalog_premium` (PostgREST): Seq-cursor paginated signed catalog & premium delta pulls.
  - `GET /bff/edge/keys`, `POST /bff/edge/profile-token`: Signed JWK manifest, revoked JTIs, and DPoP-bound DPT issuance.
  - `POST /v1/telemetry/batch` (and `/bff/edge/telemetry`): Enforces **max `100` events/batch**, **max `256 KB` payload**, **`20 req/s` per `shopper_ref`**, **`24h` clock-skew tolerance**, `Idempotency-Key` deduplication, and regex rejection of diagnostic/raw-nutrient keys ([`telemetry-gateway.mjs`](../../services/api/src/telemetry-gateway.mjs)).
  - `POST /v1/consent/register`, `POST /v1/consent/revoke`, `GET /api/bff/consent/state`, `POST /api/bff/consent/grant`, `POST /api/bff/consent/revoke`, `GET /api/bff/consent/telemetry`, `POST /api/bff/consent/dsr`: Bilingual consent lifecycle & Kenya DPA DSR submission (7-day SLA).
  - `GET /v1/canary/manifest` (and `flags.js` target `/v1/flags/manifest.json`): Signed feature-flag manifest.

### Critical Integration Gaps Observed in Codebase
1. **OIDC Client Missing for Extension & Android:** [`infra/keycloak-realm.json`](../../infra/keycloak-realm.json) currently only registers `cad-web-ui` (with web redirect URIs). A public PKCE client (e.g., `nutriscore-android` with `ke.co.nutriscore://auth/callback` / verified App Links) must be added to the Keycloak realm before mobile login works.
2. **Android Scaffold vs. Backend API Mismatch:** [`NutriScoreApiService.kt`](../core/network/src/main/kotlin/ke/co/nutriscore/core/network/api/NutriScoreApiService.kt) declares `GET api/v1/products/search`, `GET api/v1/products/{id}`, and `GET api/v1/products/{id}/price`, **none of which exist** in [`server.mjs`](../../services/api/src/server.mjs). Android should consume PostgREST `/api/catalog_releases` + `/api/catalog_products` (with an `ean_13` barcode field/index in catalog records) for offline-first parity, or add dedicated `/v1/products/*` barcode/live-price endpoints on the Node API.
3. **Legacy Extension Dead Paths:** `entitlement.js` still references `/functions/v1/entitlement` and `observed-orders-sync.js` references `/v1/commerce/observed-orders` (superseded by `telemetry.ts` -> `/v1/telemetry/batch`). Do not port these legacy URLs to Android.

### Sensitive Data, Permissions & Offline/Poor-Network Design
- **Data Localization & Compliance ([`ADR-014`](../../Docs/adr/014-kenyan-health-data-localization.md)):** Under Kenya DPA 2019 (s.40 erasure, s.43 72h breach notice, s.50 Kenyan residency), PHI/clinical data stays in sovereign Kenyan infrastructure (e.g., iColo NBO1). Avoid third-party analytics or crash SDKs that export device identifiers or health context outside Kenya.
- **Minimal Android Permissions:** `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA` (barcode/QR only, on-demand with bundled on-device ML Kit model so no shelf images leave the device), `VIBRATE` (haptic warnings), optional `POST_NOTIFICATIONS` (Android 13+). Set `android:allowBackup="false"` (currently `true` in [`AndroidManifest.xml`](../app/src/main/AndroidManifest.xml) — must be changed to prevent unencrypted ADB/cloud backup of local health-adjacent shopping records).
- **Offline & Poor-Network Resilience:** Local Room SQLite catalog + barcode/NME lookup; OkHttp with Brotli compression (`okhttp-brotli` in [`libs.versions.toml`](../gradle/libs.versions.toml)); `WorkManager` retries with exponential backoff; bounded offline telemetry queue (`1,000` events / `2 MB`); fail-static flags; monotonic clock-rollback guard (`nutri_time_guard` equivalent).

---

## 5. Operational Constraints & Success Criteria

- **Target Device & OS Expectations:** Optimized for budget-to-midrange Android handsets common in Kenya (Transsion Tecno/Infinix, Samsung Galaxy A-series; 2–4 GB RAM, intermittent 3G/4G/Wi-Fi). `minSdk = 26` (Android 8.0), `targetSdk = 34+` (Android 14+), R8 full mode shrinking, and Jetpack Macrobenchmark Baseline Profiles.
- **Accessibility Requirements (WCAG 2.2 AA):**
  - Preserve grade badge contrast (`>= 4.5:1`) and control border contrast (`>= 3.0:1`), always pairing color with explicit `A`–`E` glyphs and plain-language labels (`Everyday Choice` through `Limit Intake`).
  - Minimum `48dp × 48dp` touch targets, full TalkBack `semantics`/`contentDescription` announcements, dynamic `sp` font scaling without text truncation, bilingual English (`en`) and Kiswahili (`sw`) UI + consent notices, and non-visual haptic alerts (`VibrationEffect`) during aisle scanning.
- **Monetization & Licensing Model:**
  - Repository license: **Apache-2.0**.
  - Business model ([`Nutriscore Business Model.md`](../../Docs/Drafts/Nutriscore%20Business%20Model.md), CAD multi-tenant billing): **B2B2C healthcare-anchored SaaS** funded by clinic/hospital tenants, insurers (PMPM chronic care risk mitigation), and retail/public-health partnerships (`k >= 5` / `k >= 20` anonymized enclaves). Consumer payment stores were explicitly purged in DB v18—the Android shopper app remains **free to patients/consumers** with zero paywalls on clinical safety alerts or swaps.
- **Key Launch Success Metrics:**
  - **Latency:** Local FSA-NPS scoring `<= 20 ms` (matching the extension's `1.8 ms` measured benchmark), Share Sheet bottom-sheet render `< 150 ms`, ML Kit barcode frame recognition `< 100 ms`.
  - **Battery & Resource Footprint:** Zero background `AccessibilityService` or persistent wake locks; `< 2%` daily battery impact from `WorkManager` syncs; cold start `< 1.5 s` on 2 GB RAM devices; bounded Room cache + strict 90-day purge.
  - **Product, Clinical & Reliability Outcomes:** W4/W12 shopper retention, barcode-to-verified-swap acceptance rate, reduction in flagged high-sodium/high-sugar basket items over 90 days, crash-free sessions `>= 99.5%`, and **zero** PII/diagnosis leakage or catalog integrity failures.
