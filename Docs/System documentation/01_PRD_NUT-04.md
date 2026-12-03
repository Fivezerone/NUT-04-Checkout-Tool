# NUT-04 — Nutri-Score Checkout Tool
## Product Requirements Document (PRD)

> **Document Owner:** Product Lead & Engineering Team, NUT-04  
> **Status:** Approved — Production Baseline (v2.0)  
> **Standards:** Diátaxis Reference/Requirements, IEEE 830-1998  
> **Related Docs:** [System Architecture](./02_System_Architecture_NUT-04.md) · [API Reference](./03_API_Reference_NUT-04.md) · [Engineering Runbook](./04_Engineering_Runbook_NUT-04.md) · [Android Architecture Plan](../../android/MOBILE_ARCHITECTURE_PLAN.md)

---

## Document Control

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| **0.1** | 2026-06-01 | Kibet | Initial draft created for academic review. |
| **1.0** | 2026-08-08 | Product Team | Populated from initial extension prototype. |
| **1.1** | 2026-08-10 | Product Team | Consolidated against evidence-linked personas; flexible database design added. |
| **2.0** | 2026-11-20 | Product Team | Comprehensive update: CAD multi-tenant governance added; Supabase decommissioned (ADR-001); Dietary Profile Tokens (DPT) specified (ADR-010); 90-day device storage ceiling mandated (ADR-005); Standalone Native Android companion app requirements added (ADR-014); all requirement verification statuses updated against the 1,223-test suite. |

---

## 1. Executive Summary & Problem Framing

Urban Kenya faces a severe dual burden of malnutrition and non-communicable diseases (NCDs). Hypertension, Type 2 Diabetes, and Chronic Kidney Disease (CKD) have risen rapidly across Nairobi and other urban centers. While clinical dieticians and physicians prescribe dietary restrictions (e.g., sodium ceilings, carbohydrate limits), patients find it difficult to translate these clinical targets into daily grocery purchases.

The **NUT-04 NutriScore Kenya Platform** bridges this gap across digital e-commerce and physical retail environments. It evaluates packaged grocery items against the **FSA-NPS 2023** nutritional profiling algorithm, provides personalized clinical guardrails for four major chronic conditions, suggests healthier alternatives, and enforces strict patient privacy protections.

---

## 2. Product Personas & Stakeholder Matrix

Detailed personas are defined in [User Personas](./NUT04_User_Personas_Evidence_Grounded.md):

| Persona Code | Profile Summary | Primary Use Case | Primary Platform |
| :--- | :--- | :--- | :--- |
| **PER-01 (Peter K.)** | 42-year-old accountant with Type 2 Diabetes | Managing sugar and carbohydrate intake; discovering low-sugar staples. | Chrome Extension & Mobile App |
| **PER-02 (John M.)** | 56-year-old civil servant with Hypertension | Restricting sodium and saturated fat intake across daily grocery items. | Chrome Extension & Mobile App |
| **PER-03 (Grace N.)** | 34-year-old mother of two; household health shopper | Budget-conscious household optimization; swapping Grade D snacks for Grade B. | Chrome Extension & Mobile App |
| **PER-04 (Njeri W.)** | 27-year-old software engineer; general wellness | Quick nutritional assessment; ingredient and NOVA classification checks. | Android Mobile App (In-Store) |
| **PER-05 (Dr. Amina O.)**| Hospital Consultant Clinical Dietician | Prescribing numerical dietary ceilings (DPTs) without diagnosis leakage. | Clinic Admin Dashboard (CAD) |
| **PER-06 (Joseph K.)** | Clinic Systems Administrator & Compliance Lead | Enforcing multi-tenant data isolation and reviewing WORM audit logs. | Clinic Admin Dashboard (CAD) |

---

## 3. Functional Requirements (FR)

### FR-001: FSA-NPS 2023 Algorithmic Grading
- **Description:** The system shall calculate an objective nutritional score and assign an accessible letter grade ($A$, $B$, $C$, $D$, or $E$) using the revised FSA-NPS 2023 algorithm across foods and beverages.
- **Specification:** Incorporates negative points (energy, sugars, saturated fat, sodium) and positive points (fibre, protein). Enforces specialized calculations across five variants: `GENERAL_FOOD`, `BEVERAGE`, `ADDED_FAT`, `CHEESE`, and `RED_MEAT`.
- **Verified Current Status:** `Production / Verified`. Implemented in `src/extension/engine/fsa-nps.js` and `android/core/model/.../FsaNpsCalculator.kt`. 100% test coverage against SPF reference standards.

### FR-002: Offline-First Client Architecture
- **Description:** Product grading and constraint evaluation shall execute entirely on the client device without sending real-time browsing queries to remote servers.
- **Specification:** The Chrome extension caches verified product records in IndexedDB (`NutriScoreDB`). The Android application caches records in SQLite via Room ORM (`NutriScoreDatabase`).
- **Verified Current Status:** `Production / Verified`. Background catalog sync downloads signed releases; scoring latency is strictly under 15 milliseconds per card.

### FR-003: Chronic Disease Risk Evaluation
- **Description:** The system shall evaluate products against nutritional thresholds for four chronic metabolic conditions:
  - **Diabetes:** Flags products with sugars $>22.5\text{g}/100\text{g}$, carbohydrates $>60\text{g}/100\text{g}$, or energy $>400\text{kcal}/100\text{g}$.
  - **Hypertension:** Flags products with sodium $>600\text{mg}/100\text{g}$ or saturated fat $>5\text{g}/100\text{g}$.
  - **Kidney Disease:** Flags products with sodium $>600\text{mg}/100\text{g}$, potassium $>200\text{mg}/100\text{g}$, or protein $>15\text{g}/100\text{g}$.
  - **Obesity:** Flags products with energy $>400\text{kcal}/100\text{g}$, sugars $>22.5\text{g}/100\text{g}$, or saturated fat $>5\text{g}/100\text{g}$.
- **Verified Current Status:** `Production / Verified`. Implemented in `src/extension/background.js` and `android/core/model/.../DiseaseEvaluator.kt`.

### FR-004: Fail-Closed Product Swaps
- **Description:** The system shall recommend healthier product alternatives within the same food category.
- **Safety Invariant:** A candidate swap shall **never** be presented unless its nutritional profile is verified (`review_state >= VERIFIED`). Incomplete or unverified products are rejected. Upper nutritional thresholds must never round upward.
- **Verified Current Status:** `Production / Verified`. Implemented in `src/shared/commercial-catalogue.ts` and `src/extension/db.js`.

### FR-005: Shopping Cart Aggregation & Analytics
- **Description:** The system shall capture shopping cart contents and compute real-time basket-level health metrics: Nutri-Score distribution (percentage A through E), total sodium and sugar accumulation, and cost-health tradeoffs.
- **Verified Current Status:** `Production / Verified`. Implemented in `src/ui/src/app/components/` and `sidepanel.tsx`.

### FR-006: Multi-Retailer Supermarket Integration
- **Description:** The platform shall support real-time grocery shopping across Kenya's three major supermarket chains: **Naivas Supermarket**, **Carrefour Kenya**, and **Quickmart Kenya**.
- **Verified Current Status:** `Production / Verified`. Declarative selectors maintained in `src/extension/adapters/specs/*.json` and resolved dynamically via `AdapterRegistry`.

### FR-007: Clinical Administration & DPT Issuance
- **Description:** Licensed clinicians shall configure patient dietary limits and issue cryptographically signed **Dietary Profile Tokens (DPT)** via the Clinic Admin Dashboard (`src/ui/src/cad/`).
- **Privacy Invariant:** Tokens shall contain **zero diagnosis names** and **zero patient identifiers**, using only allowlisted dimensionless thresholds (`ALLOWLISTED_KEYS`) with step-up banding (`BANDS`).
- **Verified Current Status:** `Beta / Verified`. Core cryptography operational in `src/shared/dpt.ts`; CAD UI operational.

### FR-008: Native Android Mobile Companion
- **Description:** The platform shall provide a native Android application supporting:
  - **Share Sheet Intent (`ACTION_SEND`):** Grade products shared from mobile Chrome or retailer apps.
  - **Optical Barcode Scanner (CameraX + ML Kit):** Scan physical grocery packaging in physical supermarkets.
  - **Multi-Retailer Omni-Search:** Search products across all three retailers simultaneously.
  - **Smart Basket Optimizer:** Calculate whole-basket NutriScore and recommend cross-store savings.
- **Verified Current Status:** `In Development`. Architecture specified in `android/MOBILE_ARCHITECTURE_PLAN.md`; core models and database pass unit tests.

---

## 4. Non-Functional Requirements (NFR)

| ID | Requirement Category | Target Metric | Verified Implementation Status |
| :--- | :--- | :--- | :--- |
| **NFR-001** | **Performance (Scoring Latency)** | Under 20 ms per product card; under 300 ms for batch of 48 cards. | **PASS:** Measured at 1.8 ms per card on IndexedDB cache hits. |
| **NFR-002** | **Memory & Resource Budget** | Extension background memory <= 35 MB; Service Worker cold wake <= 50 ms. | **PASS:** Engine dependencies removed from SW wake (`background.js:13-16`). |
| **NFR-003** | **Bundle Size Constraints** | Popup <= 40 KB gz, Sidepanel <= 60 KB gz, Dashboard <= 70 KB gz, CAD <= 110 KB gz. | **PASS:** Popup 37.26 KB, Sidepanel 34.27 KB, Dashboard 69.37 KB, CAD 82.09 KB. |
| **NFR-004** | **Accessibility (WCAG 2.2 AA)** | Grade badge contrast >= 4.5:1; control borders >= 3.0:1; 12px font floor. | **PASS:** Grade B on-color 6.14:1, Grade C 8.76:1, Grade D 5.95:1, borders 3.81:1. |
| **NFR-005** | **Data Retention Ceiling** | Client-side shopping ledger purged after 90 calendar days (ADR-005). | **PASS:** Daily alarm executes `purgeLedgerOlderThan(90_DAYS)`. |
| **NFR-006** | **Host Isolation (Rule R4)** | All builds, tests, and database migrations run inside Docker. | **PASS:** Containerized CLI (`bin/nut.ps1`) verified. |
| **NFR-007** | **Zero Hardcoded PII (Rule R5)**| Zero patient reference codes, clinician IDs, or real hospital names in source. | **PASS:** Verified by `scripts/check-no-hardcoded-data.mjs`. |
| **NFR-008** | **Zero Supabase Dependencies** | Complete removal of Supabase packages, Edge Functions, and cloud tokens. | **PASS:** Verified by `scripts/check-dist.mjs` and dependency tree audit. |

---

## 5. Data Governance & Statutory Compliance

The platform operates in strict compliance with the **Kenya Data Protection Act 2019 (DPA)** and the **Kenya Health Act 2017**:

1. **Principle of Purpose Limitation:** Consumer shopping logs are stored locally on the user's device and automatically erased after 90 days (`ADR-005`).
2. **Pseudonymization & Cryptographic Masking:** Network telemetry uses synthetic ULIDs and HMAC shopper aliases (`src/shared/dpt.ts`), preventing longitudinal consumer tracking.
3. **Clinical Record Retention:** Server-side clinical prescriptions in `clinical.clinical_records` are retained for 20 years with append-only WORM audit logging (`ADR-012`).
4. **Data Localization:** All patient health data resides within sovereign Kenyan cloud infrastructure (`ADR-014`).
