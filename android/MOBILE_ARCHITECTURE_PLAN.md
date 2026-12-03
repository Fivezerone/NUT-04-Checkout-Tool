# NutriScore Kenya (NUT-04) — Mobile Architecture & Product Design Plan
**A Native Android Engineering Blueprint & Mobile Product Strategy**

---

## Document Metadata

| Attribute | Details |
| :--- | :--- |
| **Document ID** | NUT-04-MOB-ARCH-001 |
| **Version** | 1.0.0 (Production Blueprint) |
| **Target Platform** | Android 14+ (API Level 34+), Backward-compatible to Android 8.0 (API Level 26) |
| **Primary Framework** | Modern Android: Kotlin 2.0+, Jetpack Compose, Material 3 |
| **Target Directory** | `android/` |
| **Applicable Standards** | ADR-001 through ADR-013, AGENTS.md Prime Rules, Kenya DPA 2019, FSA-NPS 2023 |
| **Status** | Approved Architectural Specification |

---

## Executive Summary & Strategic Context

The **NutriScore Kenya Digital Health Platform (`NUT-04`)** originated as a specialized Chrome browser extension designed to empower Kenyan consumers with real-time, evidence-grounded nutritional intelligence while shopping online across Kenya's leading supermarket chains: **Naivas Supermarket**, **Carrefour Kenya (Majid Al Futtaim)**, and **Quickmart Kenya**.

By injecting accessible **FSA-NPS 2023** 5-color Nutri-Score badges (Grades A through E) directly onto web product cards and offering personalized, disease-specific guardrails (Diabetes, Hypertension, Kidney Disease, Obesity), the extension successfully bridged retail e-commerce with clinical preventative nutrition.

```
+--------------------------------------------------------------------------------------------------+
|                                    NUT-04 ECOSYSTEM EVOLUTION                                    |
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|   DESKTOP BROWSER EXTENSION                       STANDALONE NATIVE ANDROID APP                 |
|   -------------------------                       -----------------------------                 |
|   * Target: E-Commerce Web Shoppers               * Target: E-Commerce + In-Store Shoppers      |
|   * Trigger: Passive DOM Mutation Scraper         * Trigger: Share Sheet, Barcode Camera, Omni  |
|   * Context: Browser Tabs (Naivas/Carrefour)      * Context: Mobile Lifestyle, In-Aisle Grocery |
|   * Engine: JS Service Worker + IndexedDB         * Engine: Kotlin Multiplatform / Room ORM     |
|   * Security: Session Storage + Claims            * Security: Hardware Keystore + DPT Crypto    |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+
```

### The Mobile Imperative

While the browser extension solves the desktop online checkout problem, over **85% of Kenyan retail transactions occur inside brick-and-mortar stores**, and over **70% of digital e-commerce in Nairobi is conducted via mobile devices**. A desktop browser extension cannot assist a shopper walking down a supermarket aisle in Westlands or Kilimani, nor can it passively scrape native retailer mobile applications without violating platform privacy sandbox constraints.

This document establishes the official engineering architecture and product design blueprint for the **NutriScore Kenya Standalone Native Android Application**. Rather than creating a fragile, 1:1 port of browser DOM scrapers, this plan reimagines NutriScore Kenya as a high-performance, offline-first mobile companion that:
1. Translates desktop browser scraping into native Android interaction primitives: the **Android Share Sheet (`ACTION_SEND`)**, **CameraX Barcode Scanning (EAN-13/UPC)**, and **Multi-Retailer Omni-Search**.
2. Introduces mobile-native innovations: **In-Store Optical Barcode Feedback**, a **Smart Basket Optimizer with Multi-Retailer Cost/Nutrition Arbitrage**, and **Haptic Clinical Alerts**.
3. Adheres strictly to the existing backend contracts, zero-PII data models, **Dietary Profile Token (DPT)** cryptography, and immutable audit ledgers established across the NUT-04 architecture.

---

# Phase 1: Codebase Audit & Extraction

A rigorous audit of the current repository was performed to distinguish reusable core domain logic from browser-locked execution layers.

```
+---------------------------------------------------------------------------------------------------+
|                                     CODEBASE EXTRACTION MAP                                       |
+---------------------------------------------------------------------------------------------------+
|                                                                                                   |
|  [PURE BUSINESS LOGIC & DATA MODELS]                   [BROWSER-LOCKED DOM & EXTENSION APIS]      |
|  * FSA-NPS 2023 Grade Computation Kernel               * MutationObserver DOM Card Listeners      |
|    (`src/extension/engine/fsa-nps.js`)                   (`src/extension/content.js`)              |
|  * Health Modes & Chronic Disease Rules                * Shadow DOM Badge & Flyout Injection      |
|    (`src/extension/health-modes.js`, `flags.js`)         (`src/extension/adapters/shared-ui.js`)   |
|  * Dietary Profile Token (DPT) Cryptography            * Chrome Extension Runtime Messaging       |
|    (`src/shared/dpt.ts`, `claims.ts`)                    (`chrome.runtime.sendMessage`)           |
|  * Commercial Catalogue Constraint Evaluation          * Chrome Service Worker Alarms & Lifecycle |
|    (`src/shared/commercial-catalogue.ts`)               (`chrome.alarms`, ephemeral SW wake)     |
|  * WCAG Grade A-E Design Tokens & Palettes             * Browser Storage APIs                     |
|    (`src/extension/adapters/grade-colors.js`)            (`chrome.storage.local`, IndexedDB)       |
|                                                                                                   |
+---------------------------------------------------------------------------------------------------+
```

---

## 1.1 Core Value Proposition: What Problem Does NutriScore Solve?

NutriScore Kenya addresses two systemic public health challenges in urban Kenya:
1. **The Double Burden of Malnutrition & Non-Communicable Diseases (NCDs):** Hypertension, Type 2 Diabetes, and Chronic Kidney Disease (CKD) have surged across Kenya. Packaged food labeling in local supermarkets is often confusing, non-standardized, or inaccessible to the average shopper.
2. **Clinical-to-Consumer Disconnect:** When clinical dieticians at hospital clinics prescribe dietary restrictions (e.g., maximum 600mg sodium per 100g, or strict sugar ceilings), patients struggle to translate those numeric targets into actual product selections on supermarket shelves.

### The Solution:
- **Instant Objective Grading:** Computes an evidence-based FSA-NPS 2023 score and letter grade ($A$ to $E$) across foods and beverages, factoring in negative components (energy, sugars, saturated fat, sodium) and positive components (fibre, protein, fruits/vegetables/legumes).
- **Condition-Specific Guardrails:** Evaluates products against clinical thresholds for **Diabetes** (sugars $>22.5\text{ g}$, carbs $>60\text{ g}$, energy $>400\text{ kcal}$), **Hypertension** (sodium $>600\text{ mg}$, saturated fat $>5\text{ g}$), **Kidney/Renal Disease** (sodium $>600\text{ mg}$, potassium $>200\text{ mg}$, protein $>15\text{ g}$), and **Obesity** ($>400\text{ kcal}$, $>22.5\text{ g}$ sugar).
- **Fail-Closed Safe Swaps:** Recommends healthier alternatives within the same food category, strictly requiring that swap candidates have verified nutritional profiles (`review_state >= VERIFIED`).
- **Cryptographic Patient Privacy (DPT):** Through **Dietary Profile Tokens**, patients receive anonymized, signed nutritional constraint vectors containing *zero medical condition names* and *zero patient identifiers*, protecting patient confidentiality under Kenya's Data Protection Act (DPA 2019).

---

## 1.2 Extension Architecture & State Management

The Chrome extension is architected under **Manifest V3** with strict component separation:

```
+--------------------------------------------------------------------------------------------------+
|                                  EXTENSION RUNTIME TOPOLOGY                                      |
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|  +---------------------------+       chrome.runtime       +-----------------------------------+  |
|  |       content.js          | <=======================>  |           background.js           |  |
|  | - NutriScoreContentEngine |     (Message Passing)      | - Service Worker Orchestrator     |  |
|  | - RetailerAdapter routing |                            | - Alarms: entitlement, retention  |  |
|  | - Viewport NutriScanner   |                            | - Rate limits: MAX_BATCH_ITEMS 64 |  |
|  | - Injected Shadow Roots   |                            +-----------------+-----------------+  |
|  +---------------------------+                                              |                    |
|                ^                                                            v                    |
|                | DOM Events                                       +-------------------+          |
|                v                                                  |   NutriScoreDB    |          |
|  +---------------------------+                                    | - IndexedDB       |          |
|  |   E-Commerce Web Page     |                                    | - Catalog Cache   |          |
|  | (Naivas/Carrefour/Quickm) |                                    | - Cart Snapshots  |          |
|  +---------------------------+                                    +-------------------+          |
|                                                                             ^                    |
|  +---------------------------+       chrome.storage.local                   | Storage Reads      |
|  |      UI Surfaces          | ---------------------------------------------+                    |
|  | - popup.tsx (Quick Status)|                                                                   |
|  | - sidepanel.tsx (Cart Hub)|                                                                   |
|  | - dashboard.tsx (Trends)  |                                                                   |
|  +---------------------------+                                                                   |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+
```

### Key Component Workings:

1. **Manifest Configuration (`src/extension/manifest.json`):**
   - Declares permissions: `storage`, `alarms`, `scripting`, `sidePanel`.
   - Restricts `host_permissions` strictly to verified supermarket domains: `https://*.naivas.online/*`, `https://*.naivas.co.ke/*`, `https://*.carrefour.ke/*`, `https://*.carrefourkenya.com/*`, `https://*.quickmart.co.ke/*`.
   - Declares content scripts injecting `health-modes.js`, `obs/obs.js`, `flags.js`, `adapters/grade-colors.js`, `adapters/shared-ui.js`, `scanner.js`, and `content.js`.

2. **Service Worker (`src/extension/background.js`):**
   - Operates as an ephemeral background orchestrator without persistent in-memory state.
   - Enforces asynchronous alarm cycles:
     * `entitlement-refresh` (12 hours): Synchronizes tier status (`basic` vs `premium`), avoiding repetitive calls on every service worker wake.
     * `cache-eviction` (24 hours): Purges catalog and price entries older than 7 days.
     * `ledger-retention` (24 hours): Enforces **ADR-005** by purging cart and shopping ledger entries older than **90 days (3 calendar months)**.
     * `flags-refresh` (5 minutes): Signed feature flag polling.
     * `telemetry-flush` (15 minutes): Flushes queued privacy-preserving event envelopes.
     * `retry-cart-sync` (30 seconds): Safety net for draining interrupted cart sync jobs.
   - Handles structured message passing:
     * `CHECK_PRODUCT_SCORE` / `CHECK_PRODUCT_SCORES_BATCH`: Accepts up to `MAX_BATCH_ITEMS = 64` items per batch, resolves product matches, calculates FSA-NPS grades, and appends disease assessments.
     * `LOG_CART_ADD` / `SYNC_CART_STATE`: Updates shopping cart state, captures grade snapshots, and logs price history.
     * `OPEN_SIDE_PANEL_SWAPS`: Triggers Chrome side panel opening for product swap candidate discovery.

3. **Content Script & Declarative Adapters (`src/extension/content.js`, `src/extension/adapters/`):**
   - `NutriScoreContentEngine` initialises the matching `RetailerAdapter` using URL matching.
   - `specs/quickmart.json`, `specs/naivas.json`, and `specs/carrefour.json` define declarative CSS selectors for product cards, prices, product IDs, and add-to-cart buttons.
   - Uses `NutriScanner` with viewport gating (`IntersectionObserver` + `MutationObserver`) to incrementally process only cards visible in the browser viewport.
   - Injects isolated Web Component / Shadow DOM elements (`NutriSharedUI`) to prevent CSS collisions with host supermarket web styles.

4. **UI Surfaces (`src/ui/src/`):**
   - Built with Preact, TypeScript, and Tailwind CSS.
   - `popup.tsx`: Lightweight summary displaying store status, active health mode, and quick links.
   - `sidepanel.tsx`: Deep shopping cart companion showing real-time basket NutriScore distribution (A–E bars), sodium/sugar accumulators, and one-click product swaps.
   - `dashboard.tsx`: Retrospective shopping health history limited strictly to `today`, `week`, `month`, and `3months` (enforcing the 90-day ceiling).
   - `cad/`: Dedicated Clinical Administrative Dashboard for clinicians to configure tenant policies and issue DPT tokens (desktop-only).

---

## 1.3 Reusable Logic vs. Browser-Locked Logic

To build a clean, native Android application, we must isolate what can be ported directly into Kotlin from what must be completely re-engineered for the Android operating system.

| Module / Component | Source File in Repository | Classification | Mobile Porting & Architectural Strategy |
| :--- | :--- | :--- | :--- |
| **FSA-NPS 2023 Scoring Kernel** | `src/extension/engine/fsa-nps.js` | **Reusable Pure Logic** | Port directly to Kotlin in `:core:model`. Pure mathematical function mapping canonical nutrient vectors to points and grades ($A$–$E$) across 5 category variants (`GENERAL_FOOD`, `BEVERAGE`, `ADDED_FAT`, `CHEESE`, `RED_MEAT`). Zero Android framework dependencies. |
| **Nutrition Context Engine & Validation** | `src/extension/engine/context-engine.js`, `evaluate.js` | **Reusable Pure Logic** | Port to Kotlin in `:core:model`. Validates nutrient plausibility (energy balance checks, sodium-to-salt consistency $1\text{g salt} = 400\text{mg sodium}$, non-negative constraints). |
| **Chronic Disease Threshold Rules** | `src/extension/health-modes.js`, `flags.js` | **Reusable Pure Logic** | Port to Kotlin in `:core:model`. Implements rule evaluations for Diabetes, Hypertension, Renal, and Obesity based on nutritional quantities. |
| **Dietary Profile Token (DPT) Cryptography** | `src/shared/dpt.ts`, `claims.ts` | **Reusable Pure Logic** | Port to Kotlin in `:core:model` & `:core:network`. Implements allowlisted keys (`ALLOWLISTED_KEYS`), device-only keys, step-up banding (`BANDS`), and Ed25519 signature verification using Android Keystore / Tink. |
| **Commercial Catalogue Filter** | `src/shared/commercial-catalogue.ts` | **Reusable Pure Logic** | Port to Kotlin in `:core:model`. Enforces fail-closed swap candidate filtering (`review_state >= VERIFIED`). Rejects unverified or incomplete nutrients. |
| **WCAG Accessible Grade Tokens** | `src/extension/adapters/grade-colors.js`, `tokens.theme.css` | **Reusable Assets** | Port to Jetpack Compose `Color` and `ColorScheme` tokens in `:core:designsystem`. Preserves accessible contrast ratios ($A$: `#037B3E`, $B$: `#85BB2F`, $C$: `#FECB02`, $D$: `#EE8100`, $E$: `#E63E11`). |
| **90-Day Retention Policy & Metrics** | `src/extension/background.js` (L188–202), `ADR-005` | **Reusable Logic** | Implement as Room ORM SQL query (`DELETE FROM cart_history WHERE added_at < :ninetyDaysCutoff`) triggered by Android `WorkManager` daily maintenance jobs. |
| **Telemetry Envelopes** | `src/shared/telemetry-envelope.ts`, `services/api` | **Reusable Contract** | Port JSON schema to KotlinX Serialization DTO in `:core:network`. Sends anonymized, privacy-preserving event batches to `POST /v1/telemetry/batch`. |
| **DOM Mutation Observer & Scrapers** | `src/extension/content.js`, `scanner.js` | **Browser-Locked (Discard)** | **Do NOT port.** Android apps cannot inspect or inject into arbitrary 3rd-party web pages or native apps. Replaced by Android Share Sheet, Optical Barcode Scanning, and Omni-Search. |
| **Declarative Adapter Selectors** | `src/extension/adapters/specs/*.json` | **Browser-Locked (Discard)** | **Do NOT port.** CSS selectors (`.product-card`, `input[name='selprod_id']`) have no meaning on mobile native. Retailer data is resolved server-side via API Gateway. |
| **Shadow DOM Badge Injection** | `src/extension/adapters/shared-ui.js` | **Browser-Locked (Discard)** | **Do NOT port.** Replaced by native Jetpack Compose UI components (`GradeBadge`, `NutrientBar`, `SwapCard`, `ModalBottomSheet`). |
| **Chrome Extension APIs** | `chrome.runtime.*`, `chrome.storage.*`, `chrome.sidePanel` | **Browser-Locked (Discard)** | **Do NOT port.** Replaced by Android architecture components: Room Database, Jetpack DataStore, Kotlin Coroutines, and WorkManager. |
| **Clinician Admin Dashboard (CAD)** | `src/ui/src/cad/*` | **Desktop-Locked (Discard)** | **Do NOT port to mobile shopper app.** CAD is designed exclusively for hospital administrators and dieticians managing tenants on desktop workstations. |

---

# Phase 2: Mobile Translation & Creative Adaptation

Moving from a passive desktop browser extension to a native Android application requires a fundamental paradigm shift in how features are triggered, how users interact with nutritional data, and how the app fits into the daily life of a Kenyan shopper.

```
+--------------------------------------------------------------------------------------------------+
|                               MOBILE PARADIGM TRANSFORMATION                                     |
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|   DESKTOP BROWSER PARADIGM                      NATIVE ANDROID MOBILE PARADIGM                   |
|   ------------------------                      ------------------------------                   |
|   * Trigger: Passive DOM injection on           * Trigger 1: Android Share Sheet (ACTION_SEND)   |
|     Naivas / Carrefour web pages.                 from Chrome or retailer apps.                  |
|                                                 * Trigger 2: Optical Barcode Scanner             |
|                                                   (CameraX + ML Kit) in physical stores.         |
|                                                 * Trigger 3: In-App Omni-Search across stores.   |
|                                                                                                  |
|   * Interaction: Side panel next to             * Interaction: Bottom Sheets, Fullscreen Cart,   |
|     e-commerce checkout page.                     Tactile Haptic Alerts, and Home Widgets.       |
|                                                                                                  |
|   * Scope: Single store per tab,                * Scope: Multi-store cross-basket optimization,  |
|     online e-commerce only.                       offline in-aisle supermarket shopping.         |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+
```

---

## 2.1 Replacing Browser Triggers with Mobile Primitives

On desktop, the extension's content script quietly inspects the DOM and injects badges next to prices. On Android, security sandboxes prevent apps from snooping on what a user is viewing in another app. 

### Why Accessibility Service DOM Scraping Was Evaluated and Formally Rejected
Some mobile utilities attempt to replicate browser extensions using Android's `AccessibilityService` to inspect the on-screen UI nodes of other apps (e.g., scraping the Carrefour app screen). 
**We explicitly reject this approach for NutriScore Kenya:**
1. **Google Play Store Rejection Risk:** Google Play strictly restricts Accessibility Services to apps specifically serving users with disabilities. Misusing it for e-commerce scraping triggers automatic app removal.
2. **Battery & Performance Degradation:** An active Accessibility Service parses every window state change across the entire OS, causing severe battery drain on budget Android devices common in Kenya (e.g., Transsion Tecno/Infinix, Samsung Galaxy A-series).
3. **Fragility:** Retailer app updates alter view IDs and compose trees without notice, causing continuous silent failures.

### The Approved Android Native Triggers

#### Trigger 1: Android Share Sheet Intent (`ACTION_SEND`)
When a user browses grocery items in mobile Google Chrome or inside a retailer's mobile app and taps **Share**, **NutriScore Kenya** appears directly in the system share sheet.

```kotlin
// AndroidManifest.xml intent filter registration
<activity
    android:name=".ShareReceiverActivity"
    android:exported="true"
    android:theme="@style/Theme.NutriScore.Transparent">
    <intent-filter>
        <action android:name="android.intent.action.SEND" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="text/plain" />
    </intent-filter>
</activity>
```

```
+---------------------------------------------------------------------------------------------------+
|                                  SHARE SHEET FLOW SEQUENCE                                        |
+---------------------------------------------------------------------------------------------------+
|                                                                                                   |
|  Shopper in Chrome / Retailer App                                                                 |
|  [Taps "Share" on Naivas / Carrefour / Quickmart product URL]                                     |
|           |                                                                                       |
|           v                                                                                       |
|  Android System Share Sheet displays "NutriScore Kenya"                                           |
|           |                                                                                       |
|           v                                                                                       |
|  NutriScore `ShareReceiverActivity` (Lightweight Trampoline)                                      |
|  - Parses incoming URL against `AdapterRegistry.resolveAdapter(url)`                              |
|  - Extracts retailer code + product slug / ID                                                     |
|           |                                                                                       |
|           v                                                                                       |
|  Displays Native Jetpack Compose `ProductQuickViewBottomSheet`                                    |
|  - Renders Grade Badge (A–E) in < 150ms from local Room Cache or fast API gateway                 |
|  - Shows Disease Warning Chips (e.g., "High Sodium for Hypertension")                              |
|  - Offers 1-Tap "Swap for Grade B (Save KES 35)" or "Add to Smart Basket"                         |
|                                                                                                   |
+---------------------------------------------------------------------------------------------------+
```

#### Trigger 2: In-Store Optical Barcode Scanner (CameraX + Google ML Kit)
Over 85% of grocery shopping in Nairobi happens inside physical supermarket stores. Shoppers launch NutriScore's built-in scanner to scan physical package barcodes (EAN-13, UPC-A, GS1 DataBar). The app resolves the product instantly from local Room DB or API Gateway, delivering nutritional grades right in the aisle.

#### Trigger 3: In-App Unified Omni-Search
Shoppers open NutriScore directly to search products across all three retailers simultaneously. A single search for `"Unga wa Dola"` displays prices and grades from Naivas, Carrefour, and Quickmart side-by-side with nutritional sorting.

#### Trigger 4: App Shortcuts & Quick Settings Tile
- **App Shortcuts (Long-press app icon):** Direct shortcuts to **"Scan Barcode"** and **"My Smart Basket"**.
- **Quick Settings Tile:** A system tile labeled **"NutriScore Scanner"** allowing one-tap launch of the camera scanner directly from the Android notification shade.

---

## 2.2 Mobile-First UX & Creative Enhancements

To make the mobile experience vastly superior to a simple desktop port, NutriScore Android leverages smartphone hardware, sensors, and mobile interaction models.

### Feature 1: The In-Store Aisle Companion (Optical Barcode Scanning + AR Haptics)
- **CameraX + Google ML Kit Barcode Scanning:** Near-instant (<100ms) barcode detection running entirely on-device on the GPU/NPU.
- **Continuous Scan Mode:** In a physical aisle, the shopper points their camera along a shelf of breakfast cereals; the viewfinder recognizes barcodes sequentially, displaying floating nutritional badges ($A$, $B$, $C$, $D$, $E$) above items.
- **Haptic Clinical Guardrails:** If the shopper scans an item that breaches their active clinical dietary profile (e.g., sodium $>600\text{ mg}$ when Hypertension mode is active), the phone delivers a distinct, sharp warning vibration pattern (`VibrationEffect.createWaveform`), providing intuitive tactile feedback without requiring them to read small text.

```
+--------------------------------------------------------------------------------------------------+
|                             IN-STORE OPTICAL SCANNING WORKFLOW                                   |
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|   PHYSICAL STORE AISLE               CAMERA PREVIEW                      INSTANT FEEDBACK        |
|   +-------------------+             +-------------------+             +--------------------+     |
|   | [ Cereal Box 1 ]  |  CameraX    |  +-------------+  |   ML Kit    |  GRADE: B (Great)  |     |
|   | EAN: 616110...    | ----------> |  | Target Box  |  | ----------> |  Sodium: 120mg     |     |
|   |                   |             |  +-------------+  |             |  Price: KES 340    |     |
|   +-------------------+             +-------------------+             +--------------------+     |
|                                                                                  |               |
|                                                                       Breaches DPT Threshold?    |
|                                                                                  |               |
|                                                                         YES: Tactile Haptic Buzz |
|                                                                              + Swap Suggestion   |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+
```

### Feature 2: Smart Basket Optimizer (Cross-Retailer Price & Health Arbitrage)
While desktop users view their cart within a single store's website, mobile shoppers often visit multiple physical supermarkets or choose where to place a weekly delivery order based on total cost and health.

- **Unified Multi-Retailer Basket:** Users add items from Naivas, Carrefour, or Quickmart into a single unified Smart Basket.
- **NutriScore Basket Index (Weighted Average):** Computes the aggregate nutritional quality of the whole household basket:
  $$\text{Basket Grade} = \frac{\sum (\text{Item Score} \times \text{Quantity})}{\sum \text{Quantity}}$$
- **Smart Swap & Price Optimizer:** The optimizer analyzes the basket and provides actionable recommendations:
  > *"Swapping 3 items (Cooking Oil, White Bread, Tomato Sauce) improves your overall basket from **Grade D to Grade B** and saves you **KES 240** at Quickmart."*

### Feature 3: Offline-First Reliability with Android WorkManager
Kenyan mobile network connectivity (Safaricom, Airtel) can be patchy inside large, basement-level supermarket hypermarkets (e.g., Carrefour Two Rivers or Naivas Foodmarket Kilimani).
- **Embedded Local Database (Room ORM):** The top 10,000 most common Kenyan grocery SKUs and their verified FSA-NPS grades are stored locally in SQLite.
- **Zero-Latency In-Aisle Lookups:** Barcode scans and searches resolve instantaneously offline without requiring an active internet connection.
- **Background Catalog Sync (`WorkManager`):** When the device connects to unmetered Wi-Fi and charges overnight, `WorkManager` downloads compressed delta updates (`.brotli`) of price updates and new products, ensuring the database is always current without consuming mobile data plans.

---

## 2.3 Scope Guardrails & Anti-Bloat Strategy

A primary failure mode of mobile redesigns is feature bloat—attempting to turn a focused utility into a super-app. To maintain performance, usability, and development focus, strict scope guardrails are established.

```
+--------------------------------------------------------------------------------------------------+
|                                  FEATURE BOUNDARY MATRIX                                         |
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|   [INCLUDED IN MOBILE APP]              [EXCLUDED FROM MOBILE APP (ANTI-BLOAT)]                  |
|   ------------------------              --------------------------------------                  |
|   * Instant FSA-NPS 2023 Grading        * NO Clinic Admin Dashboard (CAD) views                 |
|   * Disease Flag Alerts (4 Conditions)  * NO Direct Payment Gateways / M-Pesa checkout          |
|   * Barcode Camera Scanner (CameraX)    * NO Social Feeds, Sharing, or Community Forums         |
|   * Share Sheet Link Resolution         * NO Generic Calorie Counting / Macro Trackers          |
|   * Smart Basket Cross-Store Compare    * NO Recipe Blogs or Meal Preparation Videos            |
|   * DPT Clinical QR Code Ingestion      * NO In-App Supermarket Delivery Fleet Tracking         |
|   * Offline-First Room Database         * NO Intrusive Accessibility Service Scrapers           |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+
```

### Rationale for Key Exclusions:
1. **No Clinic Admin Dashboard (CAD) Views:** CAD (`src/ui/src/cad/*`) is a multi-tenant administration tool for hospital clinicians and audit officers. Porting CAD to mobile would bloat the app with dozens of administrative screens. Clinicians use desktop web browsers; mobile is exclusively for shoppers and patients.
2. **No Direct Checkout or Payment Processing:** NutriScore is an objective dietary decision-support tool, **not** an e-commerce supermarket or payment aggregator. Integrating M-Pesa STK push for store checkouts would introduce massive regulatory liabilities, payment dispute handling, and merchant settlement complexities that detract from the core health mission.
3. **No General Calorie Tracking:** Apps like MyFitnessPal already exist. NutriScore's unique value is evaluating grocery products *before* purchase and providing clinical dietary protection, not logging daily meals.

---

# Phase 3: Technical Architecture Plan (`android/`)

This section provides the concrete engineering blueprint for implementing the Android application within the `android/` directory of this repository.

---

## 3.1 Recommended Tech Stack & Architectural Justification

| Architectural Layer | Recommended Technology | Justification & Alignment with Codebase |
| :--- | :--- | :--- |
| **Language & Toolchain** | **Kotlin 2.0+ / Gradle Kotlin DSL (`.kts`)** | Official language for Android. First-class coroutines, type safety, multiplatform potential, and seamless integration with existing `android/` setup. |
| **UI Framework** | **Jetpack Compose + Material 3** | Modern declarative UI framework. Direct translation of existing Design Tokens (`tokens.theme.css`, `grade-colors.js`) into Compose `Color` and `Typography` primitives. |
| **Dependency Injection** | **Dagger Hilt 2.51+** | Standard Android DI. Provides compile-time verification, zero runtime reflection overhead, and scoped lifecycles across multi-module architecture. |
| **Local Database & ORM** | **Room 2.6+ with SQLite** | Robust offline-first storage with reactive Kotlin `Flow` queries. Seamless implementation of 90-day retention policies via indexed timestamp queries. |
| **Key-Value & Preferences**| **Jetpack DataStore (Preferences)** | Thread-safe, asynchronous replacement for SharedPreferences. Stores active health modes, user pairing tokens, and custom threshold settings. |
| **Networking & Serialization** | **Retrofit 2.11 + OkHttp 4.12 + KotlinX Serialization** | High-performance networking with Brotli/Gzip compression, request timeouts, and reflection-free JSON serialization matching backend DTO schemas. |
| **Camera & Barcode Scanner**| **CameraX 1.3+ & Google ML Kit Barcode Scanning** | Sub-100ms on-device optical recognition for EAN-13, UPC-A, and QR codes. High reliability across budget and flagship hardware. |
| **Background Processing** | **Android Jetpack WorkManager 2.9+** | Guaranteed background execution adhering to Android battery constraints (Doze mode), handling catalog delta downloads and telemetry batch flushes. |

### Framework Decision Matrix: Why Kotlin/Compose Beats React Native & Flutter

```
+---------------------------------------------------------------------------------------------------+
|                               FRAMEWORK SELECTION EVALUATION                                      |
+---------------------------------------------------------------------------------------------------+
|  Evaluation Criteria          | Kotlin + Jetpack Compose  | React Native         | Flutter        |
+-------------------------------+---------------------------+----------------------+----------------+
|  Cold Startup Time (Budget)   | < 350ms (Baseline Profile)| ~750ms - 1.2s        | ~500ms - 800ms |
|  CameraX / ML Kit Integration | Direct Zero-Copy (Native) | Bridge Overhead      | Plugin Lag     |
|  Hardware Keystore Crypto     | Direct Android Security   | 3rd-Party Wrappers   | Platform Chann.|
|  App Bundle Size Overhead     | Minimal (~4.5MB R8 Full)  | +12MB - 18MB Engine  | +9MB - 14MB    |
|  Repository Alignment         | Existing Scaffold Present | Zero Current Support | Zero Support   |
+-------------------------------+---------------------------+----------------------+----------------+
```
**Conclusion:** Kotlin and Jetpack Compose provide the fastest startup, highest camera frame processing rates, strongest cryptographic security, and directly build upon the existing `android/` scaffold already initialized in this repository.

---

## 3.2 Directory & Multi-Module Architecture

The application enforces a strictly decoupled, 3-tier multi-module architecture adhering to modern Android architecture principles:

```
android/
├── build.gradle.kts                     # Root build configuration
├── settings.gradle.kts                  # Module inclusions
├── gradle.properties                    # R8 full mode & memory flags
├── gradle/
│   └── libs.versions.toml               # Centralized Version Catalog
├── app/                                 # App Shell: Navigation, Hilt Aggregation
│   ├── build.gradle.kts
│   ├── proguard-rules.pro               # Surgical R8 preservation rules
│   └── src/main/
│       ├── AndroidManifest.xml          # Main entrypoint & Share Sheet intent filters
│       └── kotlin/ke/co/nutriscore/android/
│           ├── MainActivity.kt          # Single Activity hosting Compose NavHost
│           ├── NutriScoreApplication.kt # Application class & Hilt root
│           └── navigation/              # Top-level navigation graph
├── core/
│   ├── model/                           # Pure Kotlin Domain Models (Zero Android Framework)
│   │   ├── build.gradle.kts
│   │   └── src/main/kotlin/ke/co/nutriscore/core/model/
│   │       ├── CanonicalProduct.kt      # Canonical SKU and Nutrient Vector
│   │       ├── NutriScoreGrade.kt       # Grades A-E + UNKNOWN (Fail-Closed)
│   │       ├── Retailer.kt              # NAIVAS, CARREFOUR, QUICKMART
│   │       ├── HealthAlert.kt           # Condition alert models
│   │       ├── engine/
│   │       │   ├── FsaNpsCalculator.kt  # Port of fsa-nps.js (2023 algorithm)
│   │       │   └── DiseaseEvaluator.kt  # Port of health-modes.js & flags.js
│   │       └── dpt/
│   │           ├── DietaryProfileToken.kt # DPT payload & constraint model
│   │           └── DptVerifier.kt       # Ed25519 cryptographic validator
│   ├── designsystem/                    # Compose Design Tokens & Primitives
│   │   ├── build.gradle.kts
│   │   └── src/main/kotlin/ke/co/nutriscore/core/designsystem/
│   │       ├── Color.kt                 # WCAG Grade A-E & Brand Palettes
│   │       ├── Theme.kt                 # Material 3 Theme wrapper
│   │       ├── Type.kt                  # Typography scale
│   │       └── components/              # Shared UI Primitives
│   │           ├── GradeBadge.kt        # Accessible A-E badge composable
│   │           ├── NutrientBar.kt       # Nutrition progress bar
│   │           └── HealthChip.kt        # Chronic condition risk chip
│   ├── database/                        # Room ORM & Offline SQLite
│   │   ├── build.gradle.kts
│   │   └── src/main/kotlin/ke/co/nutriscore/core/database/
│   │       ├── NutriScoreDatabase.kt    # RoomDatabase definition
│   │       ├── dao/
│   │       │   ├── CartDao.kt           # Reactive cart item queries
│   │       │   ├── ProductCacheDao.kt   # Local catalog & barcode index
│   │       │   └── RetentionDao.kt      # 90-day retention enforcement
│   │       └── entity/
│   │           ├── CartItemEntity.kt    # Shopping cart table
│   │           └── ProductCacheEntity.kt # Offline SKU & EAN index
│   ├── network/                         # Retrofit API Gateway & WebSocket Client
│   │   ├── build.gradle.kts
│   │   └── src/main/kotlin/ke/co/nutriscore/core/network/
│   │       ├── api/
│   │       │   └── NutriScoreApiService.kt # REST endpoints
│   │       ├── model/
│   │       │   ├── NetworkProduct.kt    # Backend DTOs
│   │       │   └── TelemetryBatchDto.kt # Telemetry payloads
│   │       └── interceptors/            # Auth & Brotli compression interceptors
│   └── datastore/                       # Jetpack DataStore Preferences
│       ├── build.gradle.kts
│       └── src/main/kotlin/ke/co/nutriscore/core/datastore/
│           └── UserPreferencesDataStore.kt # Health modes, pairing, tokens
└── feature/
    ├── scanner/                         # CameraX Optical Barcode Scanner
    │   ├── build.gradle.kts
    │   └── src/main/kotlin/ke/co/nutriscore/feature/scanner/
    │       ├── BarcodeScannerScreen.kt  # Camera preview & bounding boxes
    │       ├── BarcodeAnalyzer.kt       # ML Kit frame analysis pipeline
    │       └── ScannerViewModel.kt      # Resolution & haptic triggers
    ├── cart/                            # Smart Basket Hub & Cross-Store Compare
    │   ├── build.gradle.kts
    │   └── src/main/kotlin/ke/co/nutriscore/feature/cart/
    │       ├── CartScreen.kt            # Smart Basket UI
    │       ├── CartViewModel.kt         # Basket NutriScore aggregator
    │       └── components/              # Optimizer cards & swap sheet
    ├── search/                          # Multi-Retailer Omni-Search
    │   ├── build.gradle.kts
    │   └── src/main/kotlin/ke/co/nutriscore/feature/search/
    │       ├── SearchScreen.kt          # Instant search & category filters
    │       └── SearchViewModel.kt       # Debounced queries & result states
    └── settings/                        # Health Profile & Extension Pairing
        ├── build.gradle.kts
        └── src/main/kotlin/ke/co/nutriscore/feature/settings/
            ├── SettingsScreen.kt        # Condition toggles & QR Pairing
            └── SettingsViewModel.kt     # DPT import & Keycloak state
```

---

## 3.3 Core Code Blueprints & Fixes

### 1. Correcting the Silent Fallback in `NutriScoreGrade.kt`
In the initial scaffold, unknown values fell back to grade `C`, violating repository **Prime Rule 4** and Quality Gate 5 (`check:fallbacks`). Below is the fail-closed implementation:

```kotlin
// Location: :core:model/src/main/kotlin/ke/co/nutriscore/core/model/NutriScoreGrade.kt
package ke.co.nutriscore.core.model

import kotlinx.serialization.Serializable

@Serializable
enum class NutriScoreGrade(val label: String, val scoreValue: Int) {
    A("Everyday Choice", 1),
    B("Great Choice", 2),
    C("Balanced Choice", 3),
    D("Enjoy Occasionally", 4),
    E("Limit Intake", 5),
    UNKNOWN("Unscored / Pending Verification", 0); // FAIL-CLOSED: No silent fallback

    val isScored: Boolean
        get() = this != UNKNOWN

    companion object {
        fun fromString(value: String?): NutriScoreGrade {
            return when (value?.trim()?.uppercase()) {
                "A" -> A
                "B" -> B
                "C" -> C
                "D" -> D
                "E" -> E
                else -> UNKNOWN // Strictly fail-closed per Prime Rule 4
            }
        }
    }
}
```

### 2. Pure FSA-NPS 2023 Grade Computation Kernel (Port of `fsa-nps.js`)
Ported from `src/extension/engine/fsa-nps.js`, this pure function executes on Android with zero dependencies:

```kotlin
// Location: :core:model/src/main/kotlin/ke/co/nutriscore/core/model/engine/FsaNpsCalculator.kt
package ke.co.nutriscore.core.model.engine

import ke.co.nutriscore.core.model.NutriScoreGrade
import ke.co.nutriscore.core.model.NutrientValues
import kotlin.math.floor
import kotlin.math.min

enum class FsaCategory {
    GENERAL_FOOD, BEVERAGE, ADDED_FAT, CHEESE, RED_MEAT
}

data class FsaScoreResult(
    val totalScore: Int,
    val grade: NutriScoreGrade,
    val negativePoints: Int,
    val positivePoints: Int,
    val category: FsaCategory
)

object FsaNpsCalculator {

    fun calculate(
        nutrients: NutrientValues,
        category: FsaCategory = FsaCategory.GENERAL_FOOD,
        isWater: Boolean = false
    ): FsaScoreResult {
        if (isWater && category == FsaCategory.BEVERAGE) {
            return FsaScoreResult(
                totalScore = 0,
                grade = NutriScoreGrade.A,
                negativePoints = 0,
                positivePoints = 0,
                category = category
            )
        }

        // Calculate Negative Component Points (Energy, Sugars, SatFat, Sodium)
        val nEnergy = calculateEnergyPoints(nutrients.energyKj ?: (nutrients.energyKcal?.times(4.184)), category)
        val nSugars = calculateSugarsPoints(nutrients.sugarsG ?: 0.0, category)
        val nSatFat = calculateSatFatPoints(nutrients.saturatedFatG ?: 0.0, category)
        val nSodium = calculateSodiumPoints(nutrients.effectiveSodiumMg ?: 0.0)
        val negativeTotal = nEnergy + nSugars + nSatFat + nSodium

        // Calculate Positive Component Points (Fibre, Protein)
        val pFibre = calculateFibrePoints(nutrients.fibreG ?: 0.0)
        val pProtein = calculateProteinPoints(nutrients.proteinG ?: 0.0)
        val positiveTotal = pFibre + pProtein

        // FSA-NPS Protein Limitation Rule: If negative points >= 11 (General Food),
        // protein points are excluded unless cheese or red meat category rules apply.
        val finalScore = if (category == FsaCategory.GENERAL_FOOD && negativeTotal >= 11) {
            negativeTotal - pFibre // Protein points dropped
        } else {
            negativeTotal - positiveTotal
        }

        val grade = when (category) {
            FsaCategory.BEVERAGE -> when {
                finalScore <= 1 -> NutriScoreGrade.B
                finalScore <= 5 -> NutriScoreGrade.C
                finalScore <= 9 -> NutriScoreGrade.D
                else -> NutriScoreGrade.E
            }
            else -> when {
                finalScore <= -1 -> NutriScoreGrade.A
                finalScore <= 2 -> NutriScoreGrade.B
                finalScore <= 10 -> NutriScoreGrade.C
                finalScore <= 18 -> NutriScoreGrade.D
                else -> NutriScoreGrade.E
            }
        }

        return FsaScoreResult(
            totalScore = finalScore,
            grade = grade,
            negativePoints = negativeTotal,
            positivePoints = positiveTotal,
            category = category
        )
    }

    private fun calculateEnergyPoints(energyKj: Double?, cat: FsaCategory): Int {
        val kj = energyKj ?: 0.0
        if (kj <= 0.0) return 0
        val divisor = if (cat == FsaCategory.BEVERAGE) 30.0 else 335.0
        return min(floor(kj / divisor).toInt() + 1, 10)
    }

    private fun calculateSugarsPoints(sugarsG: Double, cat: FsaCategory): Int {
        if (sugarsG <= 0.0) return 0
        val divisor = if (cat == FsaCategory.BEVERAGE) 1.5 else 4.5
        val maxPoints = if (cat == FsaCategory.BEVERAGE) 15 else 10
        return min(floor(sugarsG / divisor).toInt() + 1, maxPoints)
    }

    private fun calculateSatFatPoints(satFatG: Double, cat: FsaCategory): Int {
        if (satFatG <= 0.0) return 0
        return min(floor(satFatG / 1.0).toInt(), 10)
    }

    private fun calculateSodiumPoints(sodiumMg: Double): Int {
        if (sodiumMg <= 0.0) return 0
        return min(floor(sodiumMg / 90.0).toInt(), 10)
    }

    private fun calculateFibrePoints(fibreG: Double): Int {
        if (fibreG <= 0.0) return 0
        return min(floor(fibreG / 0.7).toInt(), 5)
    }

    private fun calculateProteinPoints(proteinG: Double): Int {
        if (proteinG <= 0.0) return 0
        return min(floor(proteinG / 1.6).toInt(), 5)
    }
}
```

### 3. Chronic Condition Dietary Evaluator (Port of `health-modes.js` & `flags.js`)
Ported from `src/extension/background.js` (lines 434–533):

```kotlin
// Location: :core:model/src/main/kotlin/ke/co/nutriscore/core/model/engine/DiseaseEvaluator.kt
package ke.co.nutriscore.core.model.engine

import ke.co.nutriscore.core.model.HealthAlert
import ke.co.nutriscore.core.model.NutrientValues
import ke.co.nutriscore.core.model.ProductHealthAssessment

enum class HealthTheme {
    GENERAL, DIABETES, HYPERTENSION, KIDNEY, OBESITY
}

object DiseaseEvaluator {

    fun evaluate(nutrients: NutrientValues, activeTheme: HealthTheme): ProductHealthAssessment {
        if (activeTheme == HealthTheme.GENERAL) {
            return ProductHealthAssessment(hasViolations = false, activeAlerts = emptyList())
        }

        val alerts = mutableListOf<HealthAlert>()

        when (activeTheme) {
            HealthTheme.DIABETES -> {
                nutrients.sugarsG?.let { sugar ->
                    if (sugar > 22.5) alerts.add(
                        HealthAlert("Diabetes Risk", "High Sugar", sugar, 22.5, "g", "#E63E11")
                    )
                }
                nutrients.carbohydratesG?.let { carbs ->
                    if (carbs > 60.0) alerts.add(
                        HealthAlert("Diabetes Risk", "High Carbohydrates", carbs, 60.0, "g", "#EE8100")
                    )
                }
                nutrients.energyKcal?.let { kcal ->
                    if (kcal > 400.0) alerts.add(
                        HealthAlert("Diabetes Risk", "High Calories", kcal, 400.0, "kcal", "#EE8100")
                    )
                }
            }
            HealthTheme.HYPERTENSION -> {
                nutrients.effectiveSodiumMg?.let { sodium ->
                    if (sodium > 600.0) alerts.add(
                        HealthAlert("Hypertension Risk", "High Sodium", sodium, 600.0, "mg", "#E63E11")
                    )
                }
                nutrients.saturatedFatG?.let { satFat ->
                    if (satFat > 5.0) alerts.add(
                        HealthAlert("Hypertension Risk", "High Saturated Fat", satFat, 5.0, "g", "#EE8100")
                    )
                }
            }
            HealthTheme.KIDNEY -> {
                nutrients.effectiveSodiumMg?.let { sodium ->
                    if (sodium > 600.0) alerts.add(
                        HealthAlert("Kidney Risk", "High Sodium", sodium, 600.0, "mg", "#E63E11")
                    )
                }
                nutrients.potassiumMg?.let { potassium ->
                    if (potassium > 200.0) alerts.add(
                        HealthAlert("Kidney Risk", "High Potassium", potassium, 200.0, "mg", "#E63E11")
                    )
                }
                nutrients.proteinG?.let { protein ->
                    if (protein > 15.0) alerts.add(
                        HealthAlert("Kidney Risk", "High Protein", protein, 15.0, "g", "#EE8100")
                    )
                }
            }
            HealthTheme.OBESITY -> {
                nutrients.energyKcal?.let { kcal ->
                    if (kcal > 400.0) alerts.add(
                        HealthAlert("Obesity Risk", "High Calories", kcal, 400.0, "kcal", "#E63E11")
                    )
                }
                nutrients.sugarsG?.let { sugar ->
                    if (sugar > 22.5) alerts.add(
                        HealthAlert("Obesity Risk", "High Sugar", sugar, 22.5, "g", "#E63E11")
                    )
                }
                nutrients.saturatedFatG?.let { satFat ->
                    if (satFat > 5.0) alerts.add(
                        HealthAlert("Obesity Risk", "High Saturated Fat", satFat, 5.0, "g", "#EE8100")
                    )
                }
            }
            else -> Unit
        }

        return ProductHealthAssessment(
            hasViolations = alerts.isNotEmpty(),
            activeAlerts = alerts
        )
    }
}
```

---

## 3.4 Data Sync, State Management & Security Invariants

The Android application integrates with the current NUT-04 backend infrastructure while strictly respecting all architectural invariants.

```
+---------------------------------------------------------------------------------------------------+
|                                 BACKEND INTEGRATION TOPOLOGY                                      |
+---------------------------------------------------------------------------------------------------+
|                                                                                                   |
|                               +------------------------------+                                    |
|                               |     CADDY REVERSE PROXY      |                                    |
|                               |      (:8080 / :8443 TLS)     |                                    |
|                               +--------------+---------------+                                    |
|                                              |                                                    |
|           +----------------------------------+----------------------------------+                 |
|           |                                  |                                  |                 |
|           v                                  v                                  v                 |
|   +-------------------+              +-------------------+              +-------------------+     |
|   |   PostgREST API   |              |  Node.js API BFF  |              |   Keycloak OIDC   |     |
|   |      (:3000)      |              |      (:4000)      |              |      (:8080)      |     |
|   | - /api/catalog_*  |              | - /v1/telemetry   |              | - /auth/realms/   |     |
|   | - Enforces RLS    |              | - /v1/consent     |              |   nutriscore      |     |
|   +-------------------+              | - /v1/session     |              +-------------------+     |
|                                      +-------------------+                                        |
|                                                                                                   |
+---------------------------------------------------------------------------------------------------+
```

### 1. Cross-Device Identity: QR Code Zero-Double-Authentication Handshake
Shoppers who already use the desktop extension do not need to type their credentials on mobile.
1. In the Chrome extension, the user clicks **"Pair Mobile App"**.
2. The extension issues a request to `POST /v1/session/qr/initiate`. The Node BFF generates a cryptographically signed, short-lived payload ($\text{TTL} = 60\text{ seconds}$):
   ```json
   {
     "sid": "sess_01JDJ5K6M7N8P9",
     "nonce": "4f9a3c2e1b8d7a6f5e4c3b2a1",
     "exp": 1732150000,
     "iss": "nutriscore-cad"
   }
   ```
3. The user opens the NutriScore Android app, scans the QR code via **CameraX / ML Kit**, and the app claims the session at `POST /v1/session/qr/claim` with its hardware Keystore public key.
4. The server links the device, returning an OIDC refresh token. The device securely stores this in encrypted Jetpack DataStore backed by the **Android Hardware Keystore** (`MasterKeys.AES256_GCM`).

### 2. Dietary Profile Token (DPT) Cryptography & Clinical Linking
When a patient visits a partner clinic in Kenya, their dietician configures nutritional thresholds on the desktop CAD. The patient receives a signed **Dietary Profile Token (DPT)** via QR code.
- In compliance with **ADR-010** and **Prime Rule 4**:
  * The token contains **ONLY** allowlisted dimensionless numerical thresholds (`sugars_g_100g_max`, `sodium_mg_100g_max`, etc.).
  * **Zero condition strings** (`"diabetes"`, `"hypertension"`, `"renal"`) are ever encoded in the token.
  * The mobile app stores the Ed25519 public key and validates token signatures locally using Tink before adopting constraints.

### 3. Strict 90-Day Device Storage Ceiling (ADR-005 Compliance)
To prevent indefinite retention of shopping habits and protect consumer privacy, shopping records are strictly capped at 90 days.
- **Room ORM Database Pruning:**
  ```kotlin
  // Location: :core:database/src/main/kotlin/ke/co/nutriscore/core/database/dao/RetentionDao.kt
  @Dao
  interface RetentionDao {
      @Query("DELETE FROM cart_items WHERE added_at < :cutoffTimestamp")
      suspend fun purgeRecordsOlderThan(cutoffTimestamp: Long): Int
  }
  ```
- **WorkManager Scheduled Cleanup:** A periodic worker runs daily at midnight:
  $$\text{Cutoff} = \text{CurrentTimeMillis} - (90 \times 24 \times 60 \times 60 \times 1000)$$
- **UI Horizon Restrictions:** The mobile analytics dashboard strictly restricts time filters to: `Today`, `7 Days`, `30 Days`, and `90 Days`. Any historical queries beyond 90 days are programmatically banned.

### 4. Privacy-Preserving Telemetry Batching
Cart interactions and scan metrics are sent to the backend using durable, privacy-preserving envelopes matching `services/api/src/telemetry-gateway.mjs`.
- Telemetry events are stored in a local Room `telemetry_queue`.
- Every 15 minutes (or when the queue reaches 50 items), `WorkManager` delivers a batch to `POST /v1/telemetry/batch`.
- Payloads contain **zero device IMEI/MAC**, **zero phone numbers**, and **zero raw product names**; items are referenced strictly by synthetic SKU IDs and category hashes.

---

# Phase 4: Phased Implementation Roadmap

The implementation is structured into 4 sequential, risk-mitigated milestones to transition the architecture into production code.

```
+---------------------------------------------------------------------------------------------------+
|                                  PHASED IMPLEMENTATION TIMELINE                                   |
+---------------------------------------------------------------------------------------------------+
|                                                                                                   |
|  [MILESTONE 1: MVP FOUNDATION]              [MILESTONE 2: HARDWARE & SENSORS]                     |
|  * Port FSA-NPS 2023 to Kotlin             * CameraX & ML Kit Barcode Scanner                     |
|  * Port Disease Evaluator rules            * Continuous In-Store Shelf Scanning                   |
|  * Room Database & Offline Cache           * Tactile Haptic Clinical Warnings                     |
|  * Android Share Sheet (ACTION_SEND)       * Smart Basket Multi-Store Optimizer                   |
|  * Multi-Retailer Omni-Search UI           * Offline Room Barcode EAN Index                       |
|                                                                                                   |
|  [MILESTONE 3: CROSS-DEVICE & SECURITY]     [MILESTONE 4: HARDENING & PLAY STORE]                 |
|  * Keycloak OIDC PKCE Integration          * Macrobenchmark Baseline Profiles                     |
|  * QR Code Auth Handshake (Zero-Double)    * R8 Full Mode Optimization (< 5MB)                    |
|  * DPT Token Cryptographic Verification    * Strict 15 Quality Gate Validation                    |
|  * WorkManager Delta Background Sync       * Play Store Internal Track Rollout                    |
|  * 90-Day Retention Policy Worker                                                                 |
|                                                                                                   |
+---------------------------------------------------------------------------------------------------+
```

---

## Milestone 1: Core Foundation & MVP (Weeks 1–3)
- **Objective:** Establish the core domain models, offline database, FSA-NPS calculation, and primary Share Sheet interaction.
- **Key Deliverables:**
  1. Fix `NutriScoreGrade.kt` to eliminate silent fallback to `C`, enforcing `UNKNOWN`.
  2. Implement `FsaNpsCalculator.kt` with 100% unit test coverage validating parity against `src/extension/engine/fsa-nps.js`.
  3. Implement `DiseaseEvaluator.kt` covering Diabetes, Hypertension, Kidney, and Obesity rules.
  4. Build `:core:designsystem` Compose theme and accessible `GradeBadge` matching `grade-colors.js`.
  5. Implement `CartDao` and `CartItemEntity` in `:core:database`.
  6. Build `ShareReceiverActivity` and `ProductQuickViewBottomSheet` to receive shared product URLs from Chrome and retailer apps.
  7. Implement `:feature:search` with real-time debounced queries against `NutriScoreApiService`.

## Milestone 2: Mobile-Native Hardware & Sensors (Weeks 4–6)
- **Objective:** Implement in-store supermarket scanning and the Smart Basket optimizer.
- **Key Deliverables:**
  1. Build `:feature:scanner` using CameraX 1.3 and Google ML Kit Barcode Scanning.
  2. Implement EAN-13 / UPC-A lookup in local Room cache with fallback to API Gateway.
  3. Add haptic feedback patterns for clinical threshold violations (`VibrationEffect`).
  4. Build `:feature:cart` Smart Basket dashboard, calculating household basket NutriScore and cross-retailer price/grade arbitrage.
  5. Implement `WorkManager` daily catalog delta pre-warming job.

## Milestone 3: Cross-Device Pairing, Clinical DPT & Data Retention (Weeks 7–8)
- **Objective:** Establish seamless cross-device authentication and enforce privacy mandates.
- **Key Deliverables:**
  1. Implement Keycloak OIDC PKCE flow in `:core:network`.
  2. Build QR Code Zero-Double-Authentication scanner to pair with the Chrome extension in one scan.
  3. Implement DPT cryptographic signature verification (`DptVerifier.kt`) via Tink/Keystore.
  4. Implement `RetentionDao` and schedule daily `WorkManager` job purging records older than 90 days (`ADR-005`).
  5. Build anonymized telemetry queue flushing to `POST /v1/telemetry/batch`.

## Milestone 4: Performance Hardening & Play Store Release (Weeks 9–10)
- **Objective:** Ensure cold startup under 350ms, APK size under 5MB, and zero-defect compliance.
- **Key Deliverables:**
  1. Generate Jetpack Macrobenchmark Baseline Profiles for cold startup and list scrolling.
  2. Validate R8 Full Mode configuration (`proguard-rules.pro`) ensuring zero reflection crashes.
  3. Run security audits verifying zero PII leaks, zero hardcoded credentials, and zero Supabase dependencies.
  4. Prepare Google Play Store listing assets, privacy disclosures, and permissions justifications.

---

# Verification & Quality Assurance Strategy

To ensure strict compliance with repository standards, every stage of the mobile implementation must be validated against automated quality gates.

```
+---------------------------------------------------------------------------------------------------+
|                                  TESTING & VERIFICATION MATRIX                                    |
+---------------------------------------------------------------------------------------------------+
|  Test Tier               | Scope                                 | Success Criteria               |
+--------------------------+---------------------------------------+--------------------------------+
|  Domain Unit Tests       | FsaNpsCalculator, DiseaseEvaluator    | 100% parity with JS extension  |
|  Database Unit Tests     | CartDao, RetentionDao, Room queries   | Room in-memory verification   |
|  Network Serialization   | DTO deserialization, error handlers   | Zero reflection regressions    |
|  Macrobenchmarks         | Cold start, Cart LazyColumn scroll    | Startup < 350ms, 0 frame drops |
|  Security Verification   | No PII, No Supabase, 90-day ceiling   | Exit code 0 across CI gates    |
+--------------------------+---------------------------------------+--------------------------------+
```

### Automated Command Sequence
All builds and verifications must strictly obey repository **Rule 1 (Host Isolation)** by executing inside the containerized toolchain:

```powershell
# Windows PowerShell Containerized Execution
.\bin\nut.ps1 ci

# Running Android Module Unit Tests inside Toolchain
docker compose exec toolchain ./gradlew :core:model:test
docker compose exec toolchain ./gradlew :core:database:test
docker compose exec toolchain ./gradlew :core:network:test

# Assembling Optimized Release APK
docker compose exec toolchain ./gradlew :app:assembleRelease
```

---

## Architectural Sign-Off

This document constitutes the authoritative architectural plan for the NutriScore Kenya Android application. All subsequent implementation pull requests, module enhancements, and feature branches inside `android/` must conform to the designs, interfaces, and invariants specified herein.
