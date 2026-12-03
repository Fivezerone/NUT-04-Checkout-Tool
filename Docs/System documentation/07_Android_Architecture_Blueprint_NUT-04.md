# NUT-04 — Nutri-Score Checkout Tool
## Android Mobile Architecture & System Design Blueprint

> **Document Owner:** Mobile Engineering Team & Systems Architecture, NUT-04  
> **Status:** Approved — Authoritative Mobile Architecture (v2.0)  
> **Standards:** Diátaxis Architecture / Technical Blueprint, Android Architecture Guidelines  
> **Authoritative Companion Plan:** [MOBILE_ARCHITECTURE_PLAN.md](../../android/MOBILE_ARCHITECTURE_PLAN.md)  
> **Related Docs:** [System Architecture](./02_System_Architecture_NUT-04.md) · [PRD](./01_PRD_NUT-04.md) · [API Reference](./03_API_Reference_NUT-04.md)

---

## 1. Executive Summary & Mobile Strategy

The **NutriScore Kenya Standalone Native Android Application** expands the NUT-04 digital health platform from desktop e-commerce web shopping into physical Kenyan supermarket stores. 

While the Chrome browser extension assists shoppers on desktop websites (Naivas, Carrefour, Quickmart), over **85% of retail grocery transactions in Nairobi occur inside physical supermarket aisles**. The Android application acts as a high-performance, offline-first companion that:
1. Replaces passive desktop DOM scraping with native Android primitives: the **Android Share Sheet (`ACTION_SEND`)**, **Optical Barcode Scanning (CameraX + ML Kit)**, and **Multi-Retailer Omni-Search**.
2. Introduces mobile-native features: **In-Store Barcode Recognition with AR/Haptic Feedback**, a **Smart Basket Optimizer with Multi-Store Arbitrage**, and **WorkManager Background Delta Syncing**.
3. Anchors strictly to the self-hosted Docker microservices stack (PostgreSQL 16, Keycloak 26, PostgREST 12, Caddy 2, Node API), completely eliminating all legacy Supabase dependencies (`ADR-001`).

---

## 2. Multi-Module Architecture & Dependency Graph

To guarantee sub-second incremental builds, compile-time isolation, and clear feature boundaries, the Android codebase in `android/` is organized into a decoupled 3-tier multi-module architecture:

```mermaid
flowchart TD
    AppShell[":app (Application Shell & Hilt Aggregator)"]

    subgraph FeatureTier["Feature Modules (:feature:*)"]
        Scanner[":feature:scanner (CameraX & ML Kit)"]
        Cart[":feature:cart (Smart Basket Hub)"]
        Search[":feature:search (Omni-Search)"]
        Settings[":feature:settings (Health Profile & Pairing)"]
    end

    subgraph CoreTier["Core Primitives & Infrastructure (:core:*)"]
        DesignSystem[":core:designsystem (Compose Tokens & Badges)"]
        Model[":core:model (Pure Domain Entities & FSA Scorer)"]
        Database[":core:database (Room ORM & SQLite)"]
        Network[":core:network (Retrofit & OkHttp)"]
        DataStore[":core:datastore (Jetpack Preferences)"]
    end

    AppShell --> Scanner
    AppShell --> Cart
    AppShell --> Search
    AppShell --> Settings

    Scanner --> DesignSystem
    Scanner --> Model

    Cart --> DesignSystem
    Cart --> Model

    Search --> DesignSystem
    Search --> Model

    Settings --> DesignSystem
    Settings --> Model
    Settings --> DataStore

    Model --> Database
    Model --> Network
    Model --> DataStore
```

### 2.1 Module Responsibility Matrix

| Module | Classification | Responsibilities | Target Dependencies |
| :--- | :--- | :--- | :--- |
| `:app` | App Shell | Application entrypoint, Hilt dependency injection root, navigation graph aggregation, R8 full mode packaging. | All `:feature:*`, `:core:*` |
| `:feature:scanner` | Feature | Optical barcode camera preview (CameraX), ML Kit frame analyzer, instant grade bottom sheet, haptic alerts. | `:core:designsystem`, `:core:model` |
| `:feature:cart` | Feature | Smart Basket dashboard, basket-level NutriScore aggregation, cross-store price/health comparison. | `:core:designsystem`, `:core:model` |
| `:feature:search` | Feature | Unified multi-retailer search across Naivas, Carrefour, and Quickmart with nutritional filtering. | `:core:designsystem`, `:core:model` |
| `:feature:settings`| Feature | Dietary profile selection, clinic DPT QR code pairing, telemetry consent toggles. | `:core:designsystem`, `:core:model`, `:core:datastore` |
| `:core:designsystem`| Primitives | Jetpack Compose design tokens (`Color.kt`, `Theme.kt`), WCAG AA accessible `GradeBadge` composables. | Framework UI only |
| `:core:model` | Domain | Pure Kotlin business models (`CanonicalProduct`, `NutrientValues`), FSA-NPS 2023 scorer, DPT verification. | None (Zero Android framework) |
| `:core:database` | Infrastructure | Room ORM SQLite database (`NutriScoreDatabase`), DAOs, reactive `Flow` query providers. | `:core:model` |
| `:core:network` | Infrastructure | Retrofit 2 REST service, OkHttp client with Brotli compression, Keycloak PKCE interceptors. | `:core:model` |
| `:core:datastore` | Infrastructure | Jetpack DataStore Preferences for local health modes, auth tokens, and pairing keys. | `:core:model` |

---

## 3. Native Android Interaction Primitives

### 3.1 Android Share Sheet Intent (`ACTION_SEND`)
Replaces browser web scraping. When a shopper browses products in mobile Chrome or inside a supermarket's mobile app:
1. Shopper taps **Share** on any product link.
2. Android system share sheet displays **NutriScore Kenya**.
3. `ShareReceiverActivity` extracts the URL, resolves the retailer and product ID, queries the local cache or API gateway, and displays `ProductQuickViewBottomSheet`.
4. Renders the Nutri-Score badge, disease alerts, and 1-tap swap recommendations in <150ms.

### 3.2 In-Store Optical Barcode Scanner (CameraX + ML Kit)
- **On-Device Analysis:** CameraX frame analyzer processes image frames on-device using Google ML Kit Barcode Scanning.
- **Physical Barcode Lookup:** Matches scanned EAN-13 / UPC-A barcodes against local Room database with fallback to API Gateway.
- **Tactile Haptic Alerts:** Employs distinctive vibration waveforms (`VibrationEffect`) when a scanned product breaches a patient's active clinical DPT threshold (e.g., high sodium for hypertension/renal).

### 3.3 Rejection of Accessibility Service Scraping
Attempting to passively scrape 3rd-party retailer apps via Android `AccessibilityService` was formally evaluated and rejected:
- Violates Google Play Store developer policies, risking immediate app suspension.
- Causes excessive battery consumption on budget Android devices common in Kenya.
- Highly fragile against retailer UI view updates.

---

## 4. Domain Models & Fail-Closed Safety

### 4.1 Fail-Closed Enum Definition (`NutriScoreGrade.kt`)
In compliance with **Prime Rule 4**, unknown or unverified grades never fall back to grade `C`:

```kotlin
package ke.co.nutriscore.core.model

import kotlinx.serialization.Serializable

@Serializable
enum class NutriScoreGrade(val label: String, val scoreValue: Int) {
    A("Everyday Choice", 1),
    B("Great Choice", 2),
    C("Balanced Choice", 3),
    D("Enjoy Occasionally", 4),
    E("Limit Intake", 5),
    UNKNOWN("Unscored / Pending Verification", 0); // FAIL-CLOSED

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
                else -> UNKNOWN // Strictly fail-closed
            }
        }
    }
}
```

---

## 5. Offline Storage & Data Retention (ADR-005)

### 5.1 Room Database Topology (`:core:database`)
- **`CartItemEntity`:** Tracks items added to the mobile Smart Basket with composite primary key `[retailer, product_id]`.
- **`ProductCacheEntity`:** Local SQLite cache of the top 10,000 Kenyan grocery SKUs with secondary index on `ean_13`.
- **90-Day Retention Enforcement:** `WorkManager` executes a scheduled daily maintenance worker:
  ```kotlin
  @Query("DELETE FROM cart_items WHERE added_at < :cutoffTimestamp")
  suspend fun purgeRecordsOlderThan(cutoffTimestamp: Long): Int
  ```

---

## 6. Implementation Milestones

Detailed implementation phases are defined in `android/MOBILE_ARCHITECTURE_PLAN.md`:
1. **Milestone 1 (MVP Foundation):** Core domain models, Room database, FSA-NPS 2023 port, Share Sheet receiver, and Search UI.
2. **Milestone 2 (Hardware & Sensors):** CameraX Barcode Scanner, continuous shelf scanning, haptics, and Smart Basket optimizer.
3. **Milestone 3 (Cross-Device & Privacy):** Keycloak OIDC PKCE, QR auth pairing, DPT signature validation, and 90-day retention worker.
4. **Milestone 4 (Hardening & Play Store):** Jetpack Macrobenchmark baseline profiles, R8 full mode optimization, and Play Store release.
