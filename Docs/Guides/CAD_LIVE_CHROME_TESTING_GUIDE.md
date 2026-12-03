# NUT-04 Checkout Tool — Live Chrome & End-to-End Testing Guide

> **Scope:** Authoritative test map for the Chrome Extension (`./dist/extension`) and Clinic Admin Dashboard (`CAD`, `./dist-ui/cad`)  
> **Architecture:** Self-hosted Docker Compose stack behind Caddy (`http://localhost:8080` / `https://localhost:8443`) + Keycloak OIDC PKCE (`realm: nutriscore`) + PostgREST + Node.js BFF API (Supabase completely decommissioned per [ADR-001](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/Docs/adr/001-decommission-supabase.md))  
> **Guardrails:** Strict Host Isolation (Rule R4 — [AGENTS.md](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/AGENTS.md)), Zero Hardcoded PII (Rule R5), Zero Diagnosis Leakage (Rule R4 / ADR-010)

---

## 1. Host Isolation & Command Map

Never run `node`, `npm`, `npx`, `python`, or `psql` directly on the Windows/macOS/Linux host. The host runs **only** `git`, `docker`, and Google Chrome (`chrome://extensions` → `./dist/extension`).

| Action | Windows PowerShell | POSIX / Bash | Underlying Container / Target |
| --- | --- | --- | --- |
| Start dev stack | `.\bin\nut.ps1 up -d` | `./bin/nut up -d` | `docker compose --profile dev up --build -d` |
| Stop dev stack | `.\bin\nut.ps1 down` | `./bin/nut down` | `docker compose --profile dev down` |
| Run 18-gate CI | `.\bin\nut.ps1 ci` | `./bin/nut ci` | Rebuilds `ci` stage and runs `npm run ci` (`$LASTEXITCODE` propagated) |
| Run Playwright E2E | `.\bin\nut.ps1 e2e` | `./bin/nut e2e` | Runs `npx playwright test` in `e2e` profile (or in `toolchain` below) |
| Build extension artifact | `.\bin\nut.ps1 extension` | `./bin/nut extension` | BuildKit `--target extension-artifact` → `./dist/extension` |
| Reset Postgres schema | `.\bin\nut.ps1 db-reset` | `./bin/nut db-reset` | `dbmate down && dbmate up` (`0001`–`0005` migrations) |
| Open toolchain shell | `.\bin\nut.ps1 shell` | `./bin/nut shell` | Interactive bash inside `toolchain` (`/app`) |

---

## 2. Live Service & Ingress Topology

When `.\bin\nut.ps1 up -d` is running (`--profile dev`), inspect health with `docker compose ps`:

| Component | Compose Service | Local Gateway URL / Internal Address | Notes & Auth |
| --- | --- | --- | --- |
| **Gateway (HTTP / TLS)** | `gateway` (Caddy 2.9.1) | `http://localhost:8080` / `https://localhost:8443` | Entry proxy; `/health` & `/healthz` return `200` |
| **Clinic Admin Dashboard** | `cad` (Nginx 1.27 unprivileged) | `http://localhost:8080/cad/` (`/cad` & `/cad.html` redirect here) | Serves `./dist-ui/cad` (`build:cad`) |
| **Keycloak OIDC & Admin** | `keycloak` (Quarkus 26.2.5) | `http://localhost:8080/auth/realms/nutriscore` / `/auth/admin/` | Admin: `admin` / `.secrets/kc_admin_password` |
| **BFF & CAD Node API** | `api` (Node 22 slim, `:4000`) | `http://localhost:8080/v1/*` & `http://localhost:8080/api/v1/*` | OIDC PKCE callback, BFF session cookie + CSRF, MFA, CAD routes |
| **PostgREST REST API** | `postgrest` (v12.2.3, `:3000`) | `http://localhost:8080/api/*` (gateway strips `/api`) | JWT `app_role` & restrictive RLS enforcement |
| **PostgreSQL 16 DB** | `postgres` (16-bookworm) | Internal `postgres:5432` | DB `nutriscore`, user `nutriscore_app`, schema `0001`–`0005` |
| **Mailpit (Dev SMTP)** | `mailpit` (v1.22.3) | `http://localhost:8025` (internal `1025`) | Local email inspection |
| **Toolchain Runner** | `toolchain` (Node 22 LTS) | `docker compose exec toolchain ...` | Runs build, Vitest, Playwright Chromium + Axe |

---

## 3. Environment Builds: Automated vs Live Local Stack

Both extensions and CAD validate required build-time variables in [`src/ui/src/env.ts`](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/ui/src/env.ts) (`VITE_API_URL`, `VITE_OIDC_ISSUER`, `VITE_CLINICAL_RETENTION_YEARS=20`), rendering `EnvErrorScreen` if omitted.

Choose the mode matching your test pass:

### Mode A — Automated Chromium + Extension + Axe E2E (Fastest Full Verification)
Runs headless Chromium inside `toolchain` with the unpacked `./dist/extension`, fixture retailer DOM + global Shadow DOM portal, mocked API routes, responsive breakpoints (`1440px`, `768px`, `360px`, `720px`), and `@axe-core/playwright` audits:
```powershell
docker compose exec toolchain npx playwright test
```
> Expect `3 passed` (`e2e/extension-and-surfaces.spec.ts`):
> 1. Chrome Extension surfaces (`popup.html`, `options.html` → `dashboard.html#/care`, `sidepanel.html`, unauthenticated `ConsentGate`, authenticated `ShopperShell` + Care plan theme switch).
> 2. In-page Shadow DOM badges (`Grade E`, `Limited Info`, `Not Rated`), global flyout focus trap + `Escape` focus restoration, pre-checkout callout, and paused pill in light/dark mode.
> 3. CAD portal unauthenticated PKCE login, Light/Dark switching, authenticated BFF hydration, `AuditLogView` (`DataTable` & `360px` `RecordList`), and `PatientLinkingConsentView` with `0` Axe violations.

### Mode B — Live Manual Chrome Session Against Local Docker Stack
To click through Chrome interactively against `http://localhost:8080` (`gateway`, `keycloak`, `api`, `postgrest`, `cad`):
1. Build `./dist-ui/cad` and `./dist/extension` with local gateway endpoints inside `toolchain`:
   ```powershell
   docker compose exec -e VITE_API_URL=http://localhost:8080/api -e VITE_OIDC_ISSUER=http://localhost:8080/auth/realms/nutriscore -e VITE_CLINICAL_RETENTION_YEARS=20 toolchain npm run build
   docker compose restart cad
   ```
   *(If using TLS on `:8443`, substitute `https://localhost:8443/api` and `https://localhost:8443/auth/realms/nutriscore` per `.env.example` and trust Caddy's local root CA in Chrome.)*
2. Before pushing or finishing, restore the production-endpoint build and run the full 18-gate CI suite (`check-dist.mjs` rejects `localhost`/`127.0.0.1` in `./dist/`):
   ```powershell
   .\bin\nut.ps1 ci
   ```

---

## 4. Ecosystem Map I — Shopper Chrome Extension Verification

### 4.1 Load Unpacked Extension & Inspect Manifest V3
1. Open Google Chrome → `chrome://extensions` → enable **Developer mode**.
2. Click **Load unpacked** and select `c:\Users\USER\Documents\NUT-04 Checkout Tool\dist\extension`.
3. Click **Details** and verify [`src/extension/manifest.json`](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/extension/manifest.json):
   - Version `1.1.0`, `minimum_chrome_version: "116"`.
   - Permissions: `alarms`, `storage`, `scripting`, `sidePanel` (`identity` is **absent**).
   - Host permissions restricted to `https://` Kenyan retailers (`naivas.online`, `naivas.co.ke`, `carrefour.ke`, `carrefourkenya.com`, `quickmart.co.ke`).
4. Click **Inspect views: service worker** (`background.js`):
   - Confirm zero startup errors and confirm the `ledger-retention` daily alarm is registered (3-calendar-month cutoff per ADR-005).

### 4.2 Extension Popup (`popup.html`) & Side Panel (`sidepanel.html`)
1. Open the toolbar popup (`popup.html` at `360px` width):
   - **Header:** Left shows `NutriScore` / `Shopping Care Monitor` (or `Hi, <FirstName>`); top-right shows **only** the **Open Side Panel** (`PanelRightOpen`) icon button (`>= 36px` touch target). Verify there is **no** Care Settings icon/button and **no** theme toggle in the popup.
   - **Monitoring Card:** Shows active supermarket status (`Monitoring` / `Paused` + `Pause for 1 hour` / `Pause for today` on supported domains; `Not a supported supermarket` elsewhere).
   - **Health Mode Row:** Read-only `ConditionChip` indicator (`General Wellness` by default).
   - **Current Basket & Footer CTA:** When authenticated & consented, renders **Open Shopper Dashboard**; otherwise renders **Sign in with Clinic Credentials** or **Complete Care Consent**.
2. Click **Open Side Panel**:
   - Opens `sidepanel.html` displaying the `Refresh` action (with **no** theme switcher in the Side Panel), **Live Basket Quality** (fail-closed — shows `"No basket grade yet"` rather than guessing a grade on missing data), and **Healthy Swap** recommendations **only** for verified candidates (`reviewStateVerified === true` and Grade `A` or `B`).
3. Navigate directly to `chrome-extension://<extension-id>/options.html`:
   - Confirm `options.tsx` immediately redirects via `window.location.replace` to `dashboard.html#/care`.

### 4.3 Unauthenticated Consent Gate (`dashboard.html`)
1. With no active `patient_consent_accepted` / server consent record, opening `dashboard.html` displays [`ConsentGate`](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/ui/src/app/components/ConsentGate.tsx):
   - Renders **Consent required**, two checkboxes linking to native `<dialog>` modals (**Terms of Service** and **Privacy Policy**), and a disabled **Continue** button until both are checked.
   - Confirm there is **no** Notification Frequency dropdown anywhere on the Consent screen.

### 4.4 Shopper Dashboard (`dashboard.html` / `ShopperShell.tsx`)
Once consented (`#/overview`, `#/history`, `#/care`, `#/privacy`):
1. **Top Header Bar (Single Row):**
   - **Left:** `Back to store` icon button and `<h1>Shopping Analytics</h1>`.
   - **Right:** Active `ConditionChip` (`General Wellness`) and `Care clinic: <Clinic Name>`.
   - **Absent from Header:** Destination navigation tabs, `ThemeToggle`, and settings gear button do **not** appear in the top header.
2. **Sub-Header Control Row (Exact Left-to-Right Order):**
   - **Left:** Timeframe tabs (`Today`, `This Week`, `This Month`, `Past 3 Months` — arrow keys supported, capped at 3 calendar months per ADR-005).
   - **Center:** `<nav aria-label="Primary destinations">` with `Home`, `History (<count>)`, `Care plan`, and `Privacy` (`aria-current="page"` highlights the active view).
   - **Right:** Retailer filter pills (`All Retailers`, `Naivas`, `Carrefour`, `Quickmart`).
   - Verify resizing down to `768px`, `720px` (200% zoom), and `360px` wraps cleanly with `0` horizontal overflow and `0` text clipping.
3. **Home (`#/overview`):**
   - Displays the 4 `KpiCard` tiles (`Basket Quality`, `Items Chosen`, `Health Heads-ups`, `Nutri-Score A/B`), `Care Targets & Nutrient Adherence` (`TargetMeter` bars), `Basket Grade Quality` `DonutChart`, `Nutrient Trends` `LineTrend` (gaps preserved as broken paths when buckets are `null`), Category Spend chart (when categorized entries exist), and `Recent Purchases`.
   - Confirm the old circular **Adherence Score** gauge card does **not** render anywhere on Home.
4. **Care Plan (`#/care`):**
   - Displays Read-Only Clinical Targets + Active Threshold Limits (`600 mg` sodium, `10.0 g` sugar, `5.0 g` sat fat per 100g).
   - Displays **`Display & Language Settings`** containing **only**:
     - **Appearance:** `Light` / `Dark` / `System` (`ThemeToggle`, persisted to `ns.prefs` & `chrome.storage.local` — light is default; zero `Comfortable / Compact` buttons and zero `Notification Frequency` dropdown).
     - **Display Language:** `English (Official)` / `Kiswahili (Sanifu)`.
   - Toggle `Dark` and verify `<html data-mode="dark">` updates both Dashboard and Popup seamlessly.
5. **Privacy (`#/privacy`):**
   - Displays 3-calendar-month retention status and **Delete all my shopping data**, guarded by `<ConfirmDialog>` requiring typed phrase `DELETE`.

### 4.5 Live Retail Overlay & Shadow DOM Verification
1. Visit `https://www.naivas.online/`, `https://www.carrefour.ke/`, or `https://www.quickmart.co.ke/`.
2. Inspect injected badges on product cards (and sibling cards in the same grid — each retains its own `.nutriscore-isolated-root` badge):
   - Scored products show Nutri-Score `A`–`E` SVG/scale badge; unverified items fail closed to `Limited Info` (`insufficient_data`) or `Not Rated` (`not_attempted`).
3. Activate a badge trigger (`click` or `Enter`/`Space`) to open the global portal flyout (`#nutriscore-global-portal`):
   - Displays **Nutritional Advisory** and threshold reasons without medical diagnosis strings (`diabetes`, `hypertension`, `renal`, etc.). Zero nutrients (e.g., `0 g`) render visibly rather than hiding.
   - `Tab` cycles focus strictly inside the flyout; `Escape` closes it and restores focus to the originating badge trigger.
4. In DevTools → **Network**, verify zero PII or clinical condition labels are sent to retailer domains.

---

## 5. Ecosystem Map II — CAD & Keycloak OIDC PKCE Verification

### 5.1 Keycloak `nutriscore` Realm & Client Contract (`infra/keycloak-realm.json`)
CAD uses **OAuth 2.1 Authorization Code + PKCE (S256)** via `cad-web-ui` — Direct Access Grants (password grant) are **disabled** (`directAccessGrantsEnabled: false`), and the CAD login screen contains zero `<input type="password">` fields.

1. Open `http://localhost:8080/auth/admin/` (`admin` / password from `.secrets/kc_admin_password`) and switch realm dropdown (top-left) from `master` to **`nutriscore`**.
2. Under **Clients → `cad-web-ui`**, verify:
   - `Client authentication`: **OFF** (public PKCE client)
   - `Standard flow`: **ON**, `Direct access grants`: **OFF**, `Implicit flow`: **OFF**
   - `PKCE Code Challenge Method`: `S256`
   - Valid Redirect URIs include `http://localhost:8080/*`, `http://localhost:8080/cad/*`, `http://localhost:5173/*`, `https://cad.nutriscore.co.ke/*`
   - Default client scope includes `ns-core` mapping `tenant_id`, `app_role`, `lic_ok`, `auditor_scope`, `ver`, and `sid`.
3. Create synthetic test users (e.g., `clinician1@example.test`, `admin1@example.test`) under **Users** → set permanent password + TOTP MFA authenticator, assign a realm role (`super_admin`, `tenant_admin`, `writing_clinician`, `viewing_dietician`, `compliance_auditor`, or `commercial_stakeholder`), and set attributes `app_role`, `tenant_id` (`tenant-test-01` or clinic UUID), and `lic_ok` (`true`).

### 5.2 CAD Sign-In, BFF Session & Step-Up MFA
1. Open `http://localhost:8080/cad/`.
2. Unauthenticated state displays **`Clinic Admin Dashboard`** with **`Sign In with Keycloak SSO (PKCE)`** (and `ThemeToggle compact`).
3. Complete Keycloak SSO PKCE flow:
   - Exchanges authorization code + verifier via `POST /v1/auth/pkce-callback` (`server.mjs`), sets an HttpOnly session cookie + CSRF token (`defaultBffClient`), and hydrates capabilities from `GET /v1/capabilities`.
4. Non-patient clinical/admin roles with `acr < 2` land on [`MfaChallenge.tsx`](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/ui/src/cad/components/MfaChallenge.tsx) (`Authenticator Security Code` → `POST /v1/auth/mfa/verify`) before entering CAD views.
5. In DevTools → **Application**, verify zero DPoP keys or plaintext tokens are stored in `localStorage` or `IndexedDB`.

### 5.3 CAD Role Navigation & View Map (`CadApp.tsx` + `navigation.ts`)

| Route | Component | Roles / Capabilities | Key Chrome Test Assertions |
| --- | --- | --- | --- |
| `/` / `/overview` | Role-scoped overview (`PlatformOverviewView`, `TenantOperationsView`, `ClinicianWorkspaceView`, `DieticianInsightsView`, `AuditLogView`, `CommercialInsightsView`, `PatientCareSummaryView`) | Authenticated user | Capability-filtered sidebar & header; commercial insights enforce $k$-anonymity (`small_cell_k = 5`). |
| `/targets` | `PatientTargetsView` | `writing_clinician`, `viewing_dietician`, `tenant_admin`, `super_admin` | Create numerical targets per 100g; medical diagnosis text returns HTTP `400 DPT_PRIVACY_VIOLATION`; dual-clinician cosign required for potassium limits (self-cosign returns HTTP `403 SELF_COSIGN_PROHIBITED`). |
| `/modes` | `HealthModesView` | Clinical & admin roles | Custom rule evaluation thresholds & approval workflow. |
| `/consent` | `PatientLinkingConsentView` | Clinical & admin roles | Link codes (`LNK-...`), active/revoked consent register; clicking **Trash** opens native `<ConfirmDialog>` (`Initiate DPA s.40 Crypto-Shredding`) requiring typing the exact **`<patientRef>`** (e.g., `patient-test-01`) to trigger `POST /v1/patients/crypto-shred` → `SHREDDED-...`. |
| `/users` | `UserManagementView` | `tenant_admin`, `super_admin` | Staff onboarding & licence verification gating (`lic_ok = true`). |
| `/audit` | `AuditLogView` | `compliance_auditor`, `tenant_admin`, `super_admin` | Tri-state SHA-256 verification badge (`audit verification unavailable`, `SHA-256 chain verified`, or `Chain tampering detected`), `20 years under DPA s.46` retention notice, desktop `DataTable` (`1440px`), and mobile `RecordList` (`360px`). |
| `/billing` | `BillingSubscriptionView` | `tenant_admin`, `super_admin` | Subscription tier status, M-Pesa STK form (when enabled), invoice `DataTable`. |
| `/settings` | `TenantSettingsView` | `tenant_admin`, `super_admin` | Facility settings, rule pack defaults, minimum $k$-anonymity cohort threshold. |

---

## 6. Database, Privacy & Containerized CI Suites

Run verification scripts inside containers cleanly from the repository root:

```powershell
# Full 18-gate containerized CI (secrets, no-PII, tokens, manifest, CAD security,
# fallbacks, syntax, format, eslint, tsc, build, 69 Vitest files / 1,222 tests,
# CSS utilities, WCAG contrast, no-fixtures-in-dist, no-localhost CheckDist, budget, truncation)
.\bin\nut.ps1 ci

# Additional security & compliance checks inside toolchain
docker compose exec toolchain node scripts/check-rls-policies.mjs
docker compose exec toolchain node scripts/verify-audit-chain.mjs
docker compose exec toolchain node scripts/check-leak-proofs.mjs
docker compose exec toolchain node scripts/check-commercial-overlay.mjs
docker compose exec toolchain node scripts/check-nutriscore-assets.mjs
docker compose exec toolchain node scripts/purge-retention.mjs --dry-run
docker compose exec toolchain node scripts/release-gate.mjs   # Intentionally exits 1 until legal sign-off in compliance/launch.json

# Read-only SQL checks in Postgres
docker compose exec -T postgres psql -U nutriscore_app -d nutriscore -c "SELECT action, seq, occurred_at FROM audit.ledger ORDER BY seq DESC LIMIT 5;"
```

---

## 7. Post-Test Cleanup

1. Reset test database state and shut down containers:
   ```powershell
   .\bin\nut.ps1 db-reset
   .\bin\nut.ps1 down
   ```
2. In Chrome, remove the unpacked extension on `chrome://extensions` and clear site storage for `http://localhost:8080` if needed.
