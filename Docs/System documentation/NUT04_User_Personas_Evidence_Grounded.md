# NUT-04 — NutriScore Kenya User Personas: Evidence-Grounded Profiles

> **Document Owner:** Clinical Product Strategy & Human-Centered Design, NUT-04  
> **Status:** Approved — Production Baseline (v2.0)  
> **Standards:** Diátaxis Reference / User Research Documentation  
> **Related Docs:** [PRD](./01_PRD_NUT-04.md) · [System Architecture](./02_System_Architecture_NUT-04.md)

---

## Document Control

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| **1.0** | 2026-06-15 | Kibet | Initial proxy profiles for Personas 2 and 3. |
| **1.1** | 2026-07-20 | Kibet | Grounded Personas 1–4 on Kenya STEPS Survey 2015 and National Guidelines. |
| **2.0** | 2026-11-20 | Product Team | Expanded persona set to incorporate Clinic Admin Dashboard (CAD) clinical stakeholders: Persona 5 (Consultant Clinical Dietician) and Persona 6 (Clinic Systems Administrator & Compliance Officer), reflecting the multi-tenant healthcare model. |

---

## 1. Persona Coverage Map

| Persona Code | Name & Role | Target Segment | Primary Platform | Clinical Context & Population Anchor |
| :--- | :--- | :--- | :--- | :--- |
| **PER-01** | **Peter K. (41)**, Mid-level Accountant | Undiagnosed Majority Shopper | Chrome Extension & Mobile App | Baseline adult population; only 6.0% meet min. fruit/vegetable intake (STEPS 2015). |
| **PER-02** | **John M. (56)**, High School Teacher | Diagnosed Type 2 Diabetes | Chrome Extension & Mobile App | 3.1% national prevalence (STEPS 2015); ~4.2M modelled estimate (IDF 2021). |
| **PER-03** | **Grace N. (48)**, Small Business Owner | Diagnosed Hypertension | Chrome Extension & Mobile App | 23.8% raised BP nationally (STEPS 2015); ~30% in urban Nairobi. |
| **PER-04** | **Njeri W. (34)**, Marketing Coordinator | Primary Prevention / Family History | Android Mobile App (In-Store) | 27.9% combined overweight/obesity nationally; 49.5% among women. |
| **PER-05** | **Dr. Amina O. (39)**, Consultant Dietician | Healthcare Clinical Provider | Clinic Admin Dashboard (CAD) | Manages 150+ diabetic/renal patients; prescribes DPT numerical limits. |
| **PER-06** | **Joseph K. (45)**, Compliance Lead | Clinic Administrator & Auditor | Clinic Admin Dashboard (CAD) | Enforces Kenya DPA 2019 compliance and inspects WORM audit ledgers. |

---

## 2. Consumer Shopper Personas

### Persona 1: Peter K., 41 — Mainstream Household Shopper
- **Profile:** Married, two children, dual-income Nairobi household. High digital literacy, shops weekly on Naivas and Quickmart.
- **Health Context:** Undiagnosed; annual check-ups neglected. Represents Kenya's large undiagnosed majority at elevated metabolic risk.
- **Pain Points:** Low patience for slow checkouts; dislikes complex nutritional lectures or guilt-inducing warnings.
- **Value Realization:** Non-intrusive A–E grade badge in online checkout; 1-tap healthier staple swaps without added cognitive effort.

### Persona 2: John M., 56 — Diagnosed Type 2 Diabetes
- **Profile:** Secondary school teacher in Nairobi; diagnosed with Type 2 Diabetes 4 years ago.
- **Health Context:** Manages blood glucose through oral medication and diet. Struggles to detect hidden sugars in packaged maize meal, condiments, and breakfast cereals.
- **Pain Points:** Nutrition labels on Kenyan supermarket sites frequently omit carbohydrate breakdowns or use tiny fonts.
- **Value Realization:** Instant **Diabetes Risk** warning chips whenever sugars exceed 22.5g or carbohydrates exceed 60g per 100g. High-confidence swap recommendations for low-glycemic staples.

### Persona 3: Grace N., 48 — Diagnosed Hypertension
- **Profile:** Runs a busy retail wholesale shop in Nairobi; diagnosed with essential hypertension.
- **Health Context:** Advised by her physician to reduce sodium intake by at least 30% in accordance with national guidelines.
- **Pain Points:** Sodium and salt values are rarely standardized across Kenyan grocery listings; many items list sodium as 0 or omit it entirely.
- **Value Realization:** The extension flags products exceeding 600mg sodium per 100g, calculates effective sodium from salt ($1\text{g salt} = 400\text{mg sodium}$), and provides fail-closed low-sodium alternatives.

### Persona 4: Njeri W., 34 — Family Prevention & In-Store Shopper
- **Profile:** Mother of two young children; strong family history of diabetes. Shops predominantly in physical supermarkets (Carrefour and Naivas Foodmarket).
- **Health Context:** Focused on primary prevention—building healthy eating habits for her children before any metabolic diagnosis occurs.
- **Pain Points:** Reading tiny labels in busy supermarket aisles is time-consuming and difficult while managing children.
- **Value Realization:** The **NutriScore Android App** allows her to scan packaging barcodes (CameraX) in the aisle, receiving instant A–E grades and haptic alerts without reading fine print.

---

## 3. Clinical Healthcare Personas (CAD Stakeholders)

### Persona 5: Dr. Amina O., 39 — Consultant Clinical Dietician
- **Profile:** Licensed clinical dietician (KNDI / KMPDC registered) practicing at an outpatient metabolic clinic in Nairobi.
- **Clinical Role:** Evaluates patient lab results (HbA1c, eGFR, lipid panels), designs clinical nutritional plans, and reviews patient grocery trends.
- **Pain Points:** Patients frequently report compliance during clinical consultations but inadvertently purchase high-sodium or high-sugar packaged foods due to misleading packaging claims.
- **Value Realization:**
  - Uses the **Clinic Admin Dashboard (`src/ui/src/cad/`)** to prescribe exact numerical dietary thresholds.
  - Issues signed **Dietary Profile Tokens (DPT)** (`src/shared/dpt.ts`) that patients import directly into their NutriScore app.
  - Enjoys cryptographic certainty that patient tokens contain **zero medical diagnoses**, protecting patient confidentiality under Kenya DPA 2019.

### Persona 6: Joseph K., 45 — Clinic Systems Administrator & Compliance Lead
- **Profile:** Health Informatics Manager responsible for regulatory compliance, software procurement, and tenant privacy.
- **Role:** Enforces statutory compliance with Kenya's Data Protection Act 2019, Health Act 2017, and hospital data governance policies.
- **Pain Points:** Third-party digital health applications often leak patient identifiers or send sensitive medical data to overseas cloud servers without patient consent.
- **Value Realization:**
  - Audits tamper-evident WORM ledgers in CAD (`audit.audit_entry`) verifying SHA-256 hash chains.
  - Verifies multi-tenant isolation enforcing PostgreSQL Row Level Security (`FORCE ROW LEVEL SECURITY`).
  - Confirms that consumer device shopping records are automatically destroyed after 90 days (`ADR-005`), eliminating institutional liability.
