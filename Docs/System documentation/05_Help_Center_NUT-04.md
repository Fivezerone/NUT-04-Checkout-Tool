# NUT-04 — Nutri-Score Checkout Tool
## Help Center & User Operational Guide

> **Document Owner:** User Experience & Support Operations, NUT-04  
> **Status:** Approved — Production Baseline (v2.0)  
> **Standards:** Diátaxis User Guide / Help Center  
> **Related Docs:** [PRD](./01_PRD_NUT-04.md) · [System Architecture](./02_System_Architecture_NUT-04.md)

---

## 1. Welcome to NutriScore Kenya

NutriScore Kenya is an evidence-grounded nutritional intelligence companion for grocery shopping across Kenya's leading supermarkets: **Naivas Supermarket**, **Carrefour Kenya**, and **Quickmart Kenya**.

Whether you shop online via the **Chrome Extension** or in physical aisles using the **Android Mobile App**, NutriScore helps you choose healthier foods tailored to your personal health needs.

---

## 2. Understanding Nutri-Score Grades (A to E)

NutriScore uses the official **FSA-NPS 2023** nutritional profiling algorithm to calculate an objective grade for packaged foods and beverages:

| Grade | Color Indicator | Classification | Recommendation |
| :---: | :--- | :--- | :--- |
| **A** | Deep Green (`#037B3E`) | Everyday Choice | Highest nutritional quality; low in sugars, saturated fat, and sodium; high in fibre and protein. |
| **B** | Light Green (`#85BB2F`)| Great Choice | Wholesome dietary staple with balanced nutritional composition. |
| **C** | Yellow (`#FECB02`) | Balanced Choice | Moderate nutritional value; suitable as part of a varied diet. |
| **D** | Orange (`#EE8100`) | Enjoy Occasionally | Higher in sugars, sodium, saturated fat, or calories; enjoy in moderation. |
| **E** | Red (`#E63E11`) | Limit Intake | High in sugars, sodium, or saturated fat; consider healthier alternatives. |
| **UNKNOWN**| Gray (`#71717A`) | Pending Verification| Nutritional data is unverified or incomplete; grades are never guessed. |

---

## 3. Chronic Condition Warning Chips

If you or your doctor activate a health focus, NutriScore highlights specific nutrient risks with high-contrast warning chips:

- **Diabetes Focus:** Alerts you when a product contains high sugars ($>22.5\text{g}/100\text{g}$), high carbohydrates ($>60\text{g}/100\text{g}$), or high energy ($>400\text{kcal}/100\text{g}$).
- **Hypertension Focus:** Alerts you when a product contains high sodium ($>600\text{mg}/100\text{g}$) or high saturated fat ($>5\text{g}/100\text{g}$).
- **Kidney Disease Focus:** Alerts you when a product contains high sodium ($>600\text{mg}/100\text{g}$), high potassium ($>200\text{mg}/100\text{g}$), or high protein ($>15\text{g}/100\text{g}$).
- **Obesity Focus:** Alerts you when a product contains excessive calories ($>400\text{kcal}/100\text{g}$), high sugars, or high saturated fat.

---

## 4. How to Use the Chrome Browser Extension

### 4.1 In-Page Badge Injections
When browsing Naivas, Carrefour, or Quickmart online, NutriScore automatically displays an accessible grade badge next to every product price:
- **Hover / Click Badge:** Opens a detailed nutritional flyout showing energy, sugars, sodium, saturated fat, and fibre values per 100g.
- **View Health Alerts:** Displays any condition warning chips triggered by the product.
- **Discover Healthier Swaps:** Click **"Swap for Grade A/B"** to view verified, healthier alternatives within the same food category.

### 4.2 Shopping Cart Hub (Chrome Side Panel)
1. Click the NutriScore icon in the Chrome toolbar or click **"Open Side Panel"** on any product badge.
2. The Side Panel opens alongside your shopping cart without obscuring your view.
3. Review your **Basket Grade Distribution** (visual bar showing the percentage of Grade A, B, C, D, and E items currently in your cart).
4. Monitor cumulative sodium and sugar meters to avoid exceeding daily recommended intakes.

---

## 5. How to Use the Android Mobile Companion

The native Android app brings NutriScore intelligence directly into physical supermarket stores:

### 5.1 In-Store Barcode Scanning (CameraX)
1. Open the NutriScore app on your Android smartphone.
2. Tap the **Camera / Scan** icon.
3. Point your camera at any package barcode (EAN-13 or UPC-A).
4. The screen instantly displays the product's Nutri-Score grade, nutritional profile, and price.
5. **Tactile Haptic Feedback:** If the item exceeds your active clinical threshold (e.g., high sodium for hypertension), the phone delivers a distinct vibration alert.

### 5.2 Android Share Sheet Integration
When browsing grocery products inside mobile Chrome or inside a supermarket's mobile app:
1. Tap **Share** on any product page.
2. Select **NutriScore Kenya** from the Android system share sheet.
3. A quick-view sheet pops up from the bottom showing the product's grade, disease alerts, and swap candidates.

### 5.3 Smart Basket Optimizer
1. Add items to your mobile Smart Basket by scanning barcodes or searching.
2. The app calculates your overall basket Nutri-Score.
3. Tap **"Optimize Basket"** to see if buying certain items at an alternative supermarket or swapping 2–3 products saves you money while improving your basket grade.

---

## 6. Dietary Profile Tokens (DPT) & Clinical Pairing

If your hospital or clinic uses NutriScore CAD:
1. Your clinical dietician generates a personalized, signed **Dietary Profile Token (DPT)** QR code during your consultation.
2. Open NutriScore on your phone or extension and tap **"Scan Clinic Token"**.
3. Point your camera at the QR code.
4. NutriScore adopts your personalized nutritional limits immediately.

### Privacy Assurance (ADR-010)
- The token contains **zero medical diagnoses** and **zero patient identifiers**.
- The token contains only dimensionless numerical limits (e.g., maximum sodium per 100g).
- Your medical condition is never shared with retailers or external servers.

---

## 7. Data Privacy & Consumer Rights

In strict compliance with the **Kenya Data Protection Act 2019 (DPA)**:
- **90-Day Device Storage Ceiling:** All shopping history on your phone or browser is automatically and permanently erased after **90 days (3 months)**.
- **Offline Processing:** Nutritional grading occurs locally on your device. We do not track your browsing history.
- **Right to Erasure:** Tap **"Clear All Shopping Data"** in Settings at any time to purge your local database immediately.
