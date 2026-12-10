# NUT-04 Checkout Tool — Live Chrome Testing Guide

> **Scope:** Step-by-step Chrome testing handbook for the Shopper Chrome Extension (`./dist/extension`) and Clinic Admin Dashboard (`CAD`, `./dist-ui/cad`) across every canonical role and user domain.  
> **SSOT References:** [`config/rbac/registry.json`](../../config/rbac/registry.json) (`18` human roles + `11` `svc:*` identities), [`infra/keycloak-realm.json`](../../infra/keycloak-realm.json), [`compose.yaml`](../../compose.yaml), [`AGENTS.md`](../../AGENTS.md).  
> **Guardrails:** Host runs **only** `git`, `docker`, and Google Chrome (Rule R4). Zero real/synthetic Kenyan hospital PII (Rule R5). Zero diagnosis strings in DPTs or overlays (ADR-010).

---

## 1. Quick-Start Environment Setup

### 1.1 Prerequisite Secrets & Credentials
Ensure untracked secret files exist under `.secrets/` (see [`.secrets/README.md`](../../.secrets/README.md)):
- `.secrets/pg_password` — PostgreSQL `nutriscore_app` password
- `.secrets/kc_admin_password` — Keycloak bootstrap `admin` password

> **Keycloak Dev User Passwords:** [`infra/keycloak-realm.json`](../../infra/keycloak-realm.json) pre-imports 18 dev users (`*-dev@example.test`) **without** passwords, with `passwordPolicy: "length(12) and notUsername and notEmail"` and default required action `CONFIGURE_TOTP`.  
> `[TODO: Configure in .env]` / Set a >=12-char password for each test user in Keycloak Admin (`http://localhost:8080/auth/admin/` → realm `nutriscore` → **Users** → **Credentials**) before your first login.

### 1.2 Start Backend & Frontend Services
All commands run via Docker wrappers (`.\bin\nut.ps1` on Windows PowerShell, `./bin/nut` on POSIX):

```powershell
# 1. Start full dev stack (postgres, migrate, keycloak, postgrest, opa, api, gateway, cad, mailpit, toolchain)
.\bin\nut.ps1 up -d

# 2. Verify all services are running/healthy
docker compose ps
```

| Service | Host URL | Purpose |
| --- | --- | --- |
| **Caddy Gateway** | `http://localhost:8080` / `https://localhost:8443` | Entry reverse proxy (`/health`, `/healthz` → `200`) |
| **Clinic Admin Dashboard (CAD)** | `http://localhost:8080/cad/` | Nginx serving `./dist-ui/cad` (`/cad` & `/cad.html` redirect here) |
| **Keycloak OIDC & Admin** | `http://localhost:8080/auth/admin/` | Realm `nutriscore` (`admin` / `.secrets/kc_admin_password`) |
| **Node.js API & BFF** | `http://localhost:8080/v1/*`, `/api/v1/*`, `/bff/*` | PKCE callback, BFF `__Host-ns_sid` session, MFA, OPA PEP |
| **PostgREST** | `http://localhost:8080/api/*` | RLS-enforced REST API (gateway strips `/api`) |
| **Mailpit (Dev SMTP)** | `http://localhost:8025/` | Captures CAD 6-digit Email OTP codes |

### 1.3 Build & Load / Reload the Unpacked Chrome Extension
> **Important:** `scripts/build-ext.mjs` (`build:ext`) **rejects** `localhost`/`127.0.0.1` in `VITE_API_URL` and `VITE_OIDC_ISSUER`, and `scripts/check-dist.mjs` enforces clean production endpoints in `./dist/` before commit. Always build the extension artifact with `.\bin\nut.ps1 extension` (uses `Dockerfile` defaults `https://api.nutriscore.co.ke/api` and `https://auth.nutriscore.co.ke/realms/nutriscore`). Meanwhile, CAD (`./dist-ui/cad`) automatically resolves local gateway endpoints at runtime via `GET /v1/config/public` (`src/ui/src/env.ts`).

- [ ] Build the extension artifact into `./dist/extension`:
  ```powershell
  .\bin\nut.ps1 extension
  ```
- [ ] Open `chrome://extensions` and enable **Developer mode**.
- [ ] Click **Load unpacked** → select `c:\Users\USER\Documents\NUT-04 Checkout Tool\dist\extension` (or click the **Reload** icon `↻` after rebuilding).
- [ ] Click **Details** and confirm [`src/extension/manifest.json`](../../src/extension/manifest.json):
  - Version `1.1.0`, `minimum_chrome_version: "116"`.
  - Permissions: `alarms`, `storage`, `sidePanel` (`identity` and `scripting` are absent).
  - Host permissions: `https://*.naivas.online/*`, `https://*.naivas.co.ke/*`, `https://*.carrefour.ke/*`, `https://*.carrefourkenya.com/*`, `https://*.quickmart.co.ke/*`, `https://api.nutriscore.co.ke/*`.
- [ ] Click **Inspect views: service worker** (`background.js`) and confirm zero startup errors and active alarms (`ledger-retention`, `cache-eviction`, `flags-refresh`, `telemetry-flush`).

### 1.4 Browser, Cookie & Storage Prerequisites
- **HTTPS vs HTTP (`__Host-ns_sid`):** The BFF sets `__Host-ns_sid; Path=/; HttpOnly; Secure; SameSite=Strict`. Prefer `https://localhost:8443/cad/` (accept Caddy's local `tls internal` cert in Chrome or click through the interstitial), or use `http://localhost:8080/cad/` (Chrome treats `localhost` as a trustworthy origin for `Secure` cookies; see Troubleshooting if cookies do not stick).
- **Optional BFF Session Persistence Flag (`ns.cad.bff_client`):** By default (`src/ui/src/cad/flags.ts`), `ns.cad.bff_client` is `false`: login hydrates React state on PKCE callback, and full page reloads revert to unauthenticated unless `ns.cad.bff_client` is enabled in DevTools **Console**:
  ```js
  sessionStorage.setItem('ns_flags', JSON.stringify({ 'ns.cad.bff_client': true }))
  ```
  *(Note: When `ns.cad.bff_client` is `true`, `deriveNavigationFromCapabilities` hides `billing` and `platform` tabs in `SidebarNavigation`; leave it `false` to test full static `ROLE_NAV_ITEMS` tabs, or toggle it to test `/v1/capabilities` hydration on reload.)*
- **Automated Verification Commands (Inside Container):**
  ```powershell
  # Full containerized CI suite (secrets, no-PII, tokens, manifest lock, residency, RBAC, routes, RLS, census, OPA, lint, typecheck, build, Vitest, contrast, dist, budgets)
  .\bin\nut.ps1 ci

  # Automated Playwright Chromium + Extension + Axe E2E suite
  docker compose exec toolchain npx playwright test
  ```

---

## 2. Role & Domain Matrix (Reference Table)

All 18 human roles are defined in [`config/rbac/registry.json`](../../config/rbac/registry.json) and pre-imported in [`infra/keycloak-realm.json`](../../infra/keycloak-realm.json).

| Role Name | User Domain | Entry URL / Extension View | Auth Method / Test Credentials | Key Permitted Actions |
| --- | --- | --- | --- | --- |
| `role:patient` | **A** (`hospital`) | Extension (`popup.html`, `sidepanel.html`, `dashboard.html`, `options.html`) + CAD (`http://localhost:8080/cad/`) | OIDC PKCE (`patient-dev` / `patient-dev@example.test`, `[TODO: Configure in .env]`); **MFA not required** | View grocery grades/swaps; manage C1–C4 consents, DSRs, & local 90-day data erasure; view CAD `PatientCareSummaryView` |
| `role:writing_clinician` | **A** (`hospital`) | `http://localhost:8080/cad/` (`/`, `/targets`, `/modes`, `/consent`, `/digest`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** + `lic_ok=true` (`clinician-dev` / `clinician-dev@example.test`, `[TODO: Configure in .env]`) | Prescribe/cosign numerical targets; edit health modes; generate patient link codes; crypto-shred patients (DPA s.40) |
| `role:clinical_staff_dietitian` | **A** (`hospital`) | `http://localhost:8080/cad/` (`/`, `/targets`, `/modes`, `/consent`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`dietitian-dev` / `dietitian-dev@example.test`, `[TODO: Configure in .env]`) | View dietetic cohort trends, targets, health modes, and consents; propose adaptations & log care contacts (cannot sign ceilings) |
| `role:hospital_compliance_admin` | **A** (`hospital`) | `http://localhost:8080/cad/` (`/`, `/users`, `/consent`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`compliance-admin-dev` / `compliance-admin-dev@example.test`, `[TODO: Configure in .env]`) | Tenant ops overview; propose W7 hospital staff invites; view consents/DSRs; verify tenant SHA-256 audit ledger |
| `role:hospital_billing_admin` | **A** (`hospital`) | `http://localhost:8080/cad/` (`/`, `/billing`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`billing-admin-dev` / `billing-admin-dev@example.test`, `[TODO: Configure in .env]`) | View tenant billing/invoices; initiate M-Pesa STK subscription renewal; export care timelogs |
| `role:insurer_enclave_consumer` | **A** (`insurer`) | `http://localhost:8080/cad/` (`/`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`insurer-dev` / `insurer-dev@example.test`, `[TODO: Configure in .env]`) | View `k >= 5` / `k >= 20` non-adverse commercial/payer enclave aggregates (`CommercialInsightsView`) |
| `role:retailer_enclave_consumer` | **A** (`retailer`) | `http://localhost:8080/cad/` (`/`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`retailer-dev` / `retailer-dev@example.test`, `[TODO: Configure in .env]`) | View `k >= 20` retail enclave aggregates (`CommercialInsightsView`); read/submit unverified catalogue feeds |
| `role:cpg_brand_sponsor` | **A** (`cpg`) | `http://localhost:8080/cad/` (`/`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`cpg-sponsor-dev` / `cpg-sponsor-dev@example.test`, `[TODO: Configure in .env]`) | View commercial aggregates (`CommercialInsightsView`); submit unverified SKUs/sponsorship slots |
| `role:independent_evaluator` | **A** (`evaluator`) | `http://localhost:8080/cad/` (`/`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`evaluator-dev` / `evaluator-dev@example.test`, `[TODO: Configure in .env]`) | Read-only audit trail (`AuditLogView`) & enclave/catalogue oversight within signed protocol window |
| `role:safety_ethics_board_member` | **A** (`independent`) | `http://localhost:8080/cad/` (`/`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`ethics-board-dev` / `ethics-board-dev@example.test`, `[TODO: Configure in .env]`) | Review audit trail (`AuditLogView`), safety events, and Stage 1 rules |
| `role:cto` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/platform`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`cto-dev` / `cto-dev@example.test`, `[TODO: Configure in .env]`) | Cross-tenant portfolio (`PlatformOverviewView`), switch tenant selector, read audit trail, update tenant/platform settings |
| `role:lead_data_scientist` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/modes`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`data-scientist-dev` / `data-scientist-dev@example.test`, `[TODO: Configure in .env]`) | View commercial/programme adoption (`CommercialInsightsView`), inspect/propose Stage 1 health modes (`/modes`) |
| `role:clinical_lead` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/targets`, `/modes`, `/users`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** + `lic_ok=true` (`clinical-lead-dev` / `clinical-lead-dev@example.test`, `[TODO: Configure in .env]`) | Clinical workspace, attest KMPDC medical licences (`/users`), approve Stage 1 health modes, veto sponsorships, read audit |
| `role:catalogue_reviewer` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`catalogue-reviewer-dev` / `catalogue-reviewer-dev@example.test`, `[TODO: Configure in .env]`) | Verify/approve nutritional catalogue entries (walled off from commercial roles); read audit trail (`AuditLogView`) |
| `role:security_privacy_lead` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/platform`, `/consent`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`security-lead-dev` / `security-lead-dev@example.test`, `[TODO: Configure in .env]`) | Cross-tenant platform overview (`/platform`), consent/DPIA oversight (`/consent`), audit log export/verify (`/audit`) |
| `role:platform_operator` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/platform`, `/users`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`platform-operator-dev` / `platform-operator-dev@example.test`, `[TODO: Configure in .env]`) | Dual-control W7 staff provisioning & activation (`/users`), tenant switching, tenant settings (`PATCH`), HSM key rotation |
| `role:key_custodian` | **B** (`independent`) | `http://localhost:8080/cad/` (`/`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`key-custodian-dev` / `key-custodian-dev@example.test`, `[TODO: Configure in .env]`) | 2-of-3 quorum HSM key rotation approvals and read audit trail (`AuditLogView`) |
| `role:general_counsel` | **B** (`platform`) | `http://localhost:8080/cad/` (`/`, `/consent`, `/audit`, `/settings`) | OIDC PKCE + **MFA (`acr=2`)** (`general-counsel-dev` / `general-counsel-dev@example.test`, `[TODO: Configure in .env]`) | ODPC/DHA statutory audit trail (`AuditLogView`), consent registry inspection (`/consent`) |

> **Service Identities (Non-UI):** `svc:token_exchange`, `svc:profile_signer`, `svc:telemetry_gateway`, `svc:scoring`, `svc:enclave_hospital`, `svc:enclave_payer`, `svc:enclave_retail`, `svc:audit_writer`, `svc:audit_anchor`, `svc:consent_pdp`, and `svc:catalogue_signer` are backend M2M identities (no `nav_items`, no Chrome login).

---

## 3. Standard Navigation Workflows (By Role & Domain)

### Standard CAD Login & Step-Up MFA Procedure (Applies to All Non-Patient Roles)
1. Execute the [Role-Switching & Reset Protocol](#4-role-switching--reset-protocol) before starting a new role.
2. Open `http://localhost:8080/cad/` (or `https://localhost:8443/cad/`).
3. Verify zero `<input type="password">` elements exist on the CAD login card, then click **Sign In with Keycloak SSO (PKCE)**.
4. Authenticate on Keycloak (`http://localhost:8080/auth/realms/nutriscore/...`) with the target `*-dev@example.test` user.
5. On return to CAD, if `MfaChallenge` (`Multi-Factor Authentication`) appears:
   - **Option A (Email OTP):** Click **Email 6-digit security code** → open Mailpit (`http://localhost:8025/`) → enter the 6-digit OTP → click **Verify & Continue to CAD**.
   - **Option B (TOTP):** Click **Set up Authenticator App (TOTP)** (first time) or use your configured Keycloak TOTP app → enter 6 digits → click **Verify & Continue to CAD**.
6. Confirm the top bar displays the expected role badge and **`MFA verified`**.

---

### 3.1 Domain A — Patient / Shopper (`role:patient`)

#### A. Chrome Extension Surfaces (Shopper Domain)
- **Login / Session Setup:**
  - [ ] Load `./dist/extension` on `chrome://extensions`; open `chrome-extension://<id>/dashboard.html`.
  - [ ] If unauthenticated/unconsented (`ConsentGate` shows **Consent required**), open **Terms of Service** and **Privacy Policy** `<dialog>` modals, check both boxes, and click **Continue**.
  - [ ] For authenticated patient sync, ensure `nutri_oidc_session` is stored in `chrome.storage.local` (or test offline/local shopper mode).
- **Core Path Verification:**
  - [ ] **Retailer Overlay:** Visit `https://www.naivas.online/`, `https://www.carrefour.ke/`, or `https://www.quickmart.co.ke/`. Verify product cards receive `.nutriscore-isolated-root` badges (`A`–`E`, `Limited Info`, or `Not Rated`). Click a badge to open `#nutriscore-global-portal`, verify **Nutritional Advisory** shows zero diagnosis terms and renders `0 g` values visibly, and press `Tab` (focus trapped) then `Escape` (closes & restores focus).
  - [ ] **Popup (`popup.html`):** Click toolbar icon (`360px` width). Confirm header has **only** the **Open Side Panel** button (no settings gear, no theme toggle). Test **Pause monitoring...** → `Pause for 1 hour` / `Pause for today` → **Resume**.
  - [ ] **Side Panel (`sidepanel.html`):** Click **Open Side Panel**. Click **Refresh**; verify **Live Basket Quality** shows `No basket grade yet` when empty (fail-closed) and **Healthy Swap** appears only for `reviewStateVerified === true` Grade `A`/`B` items.
  - [ ] **Options Redirect (`options.html`):** Open `chrome-extension://<id>/options.html` → verify immediate redirect to `dashboard.html#/care`.
  - [ ] **Shopper Dashboard (`dashboard.html`):** Verify sub-header tabs (`Today`, `This Week`, `This Month`, `Past 3 Months` — no `year`/`all`), destinations (`Home` `#/overview`, `History` `#/history`, `Care plan` `#/care`, `Privacy` `#/privacy`), and retailer pills (`All Retailers`, `Naivas`, `Carrefour`, `Quickmart`). On `#/care`, toggle `Light` / `Dark` / `System` and `English (Official)` / `Kiswahili (Sanifu)`. On `#/privacy`, inspect C1–C4 toggles and test **Delete all my shopping data** (`ConfirmDialog` requires typing `DELETE`).
- **Boundary Check:**
  - [ ] Navigate to an excluded retailer path (e.g. `/login`, `/account`, `/checkout/payment`): confirm `content.js` logs `Excluded path detected; failing open cleanly.` and injects zero badges.

#### B. CAD Portal (`role:patient`)
- **Login / Session Setup:**
  - [ ] Sign in at `http://localhost:8080/cad/` as `patient-dev` (`patient-dev@example.test`). Confirm `MfaChallenge` is **bypassed** (`mfaRequired === false` for `role:patient`).
- **Core Path Verification:**
  - [ ] Confirm `/` loads `PatientCareSummaryView` (**Your clinical nutrition support** / **Continue in your shopper dashboard**).
  - [ ] Verify sidebar shows only `Overview`, `Clinical targets`, `Linking & consent`, `Tenant settings`.
- **Boundary Check:**
  - [ ] Navigate directly to `http://localhost:8080/cad/users` or `/audit` or `/billing` → confirm router falls back to `PatientCareSummaryView`; calling `GET /v1/patients` returns HTTP `403 ACCESS_DENIED`.

---

### 3.2 Domain A — Hospital Clinical & Administrative Roles

#### `role:writing_clinician`
- **Login / Session Setup:**
  - [ ] Sign in as `clinician-dev` (`clinician-dev@example.test`, `lic_ok=true`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`ClinicianWorkspaceView`):** Verify KPI cards (`Patients linked`, `Pending co-sign`, `Critical rules`) and click **Digest & Adaptation** (`/digest`) to load `HospitalDigestAdaptationView`.
  - [ ] **`/targets` (`PatientTargetsView`):** Click **Prescribe target**, create a numeric threshold (e.g. `SodiumMG` `<= 600 mg`), and verify table refresh.
  - [ ] **`/modes` (`HealthModesView`):** Inspect presets (`diabetes`, `hypertension`, `kidney`), add/save a health mode rule.
  - [ ] **`/consent` (`PatientLinkingConsentView`):** Click **Generate Patient Link Code** (`LNK-...`). Test **Trash** action → `<ConfirmDialog>` (`Initiate DPA s.40 Crypto-Shredding`) requires typing the exact `patientRef` (e.g. `patient-test-01`).
- **Boundary Check:**
  - [ ] Attempt to prescribe a target containing `diagnosis` or `condition` fields → API returns HTTP `400 DPT_PRIVACY_VIOLATION`. Attempt to self-cosign own target (`POST /v1/targets/:id/cosign`) → API returns HTTP `403 SELF_COSIGN_FORBIDDEN`. Direct `/users` or `/billing` routes fall back to overview.

#### `role:clinical_staff_dietitian`
- **Login / Session Setup:**
  - [ ] Sign in as `dietitian-dev` (`dietitian-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`DieticianInsightsView`):** Verify **Nutrient trajectory** chart/empty state and **Review data scope** button.
  - [ ] **`/targets`, `/modes`, `/consent`:** Confirm read-only access to targets, health modes, and linking/consent records.
- **Boundary Check:**
  - [ ] On `/targets` and `/consent`, confirm **Prescribe target** and **Generate Patient Link Code** buttons are **hidden** (`isWritingClinician === false`); `POST /v1/targets` returns HTTP `403 FORBIDDEN_ROLE`.

#### `role:hospital_compliance_admin`
- **Login / Session Setup:**
  - [ ] Sign in as `compliance-admin-dev` (`compliance-admin-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`TenantOperationsView`):** Verify operational queue cards (`Licence verification`, `Consent review`, `Billing review`).
  - [ ] **`/users` (`UserManagementView`):** Click **Provision member** → confirm dropdown offers only hospital-scoped roles (`role:writing_clinician`, `role:clinical_staff_dietitian`, `role:hospital_compliance_admin`, `role:hospital_billing_admin`). Submit a W7 invitation (`invited` status).
  - [ ] **`/consent`:** Verify read access to tenant consents/links and ability to revoke consent.
  - [ ] **`/audit` (`AuditLogView`):** Verify tri-state badge (`SHA-256 chain verified`, `Chain break detected`, or `Audit verification unavailable`), `20 years under DPA s.46`, desktop `DataTable` (`1440px`), and mobile `RecordList` (`360px`).
- **Boundary Check:**
  - [ ] Confirm **Attest KMPDC Licence** and **Approve W7 Activation** buttons do not appear; calling `PATCH /v1/staff/:id` with `licence_verified: true` returns HTTP `403 LICENCE_ATTESTATION_CLINICAL_LEAD_ONLY`, and `POST /v1/patients/crypto-shred` returns HTTP `403 FORBIDDEN_ROLE`.

#### `role:hospital_billing_admin`
- **Login / Session Setup:**
  - [ ] Sign in as `billing-admin-dev` (`billing-admin-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`TenantOperationsView`):** Verify tenant operations overview.
  - [ ] **`/billing` (`BillingSubscriptionView`):** Inspect subscription status, invoice `DataTable`, and (when M-Pesa form is enabled) test STK push request (`POST /v1/billing/stk-push`).
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/users`, or `/audit` → falls back to overview; `GET /v1/targets` and `GET /v1/audit` return HTTP `403 FORBIDDEN_ROLE`.

---

### 3.3 Domain A — Commercial, Enclave & External Oversight Roles

#### `role:insurer_enclave_consumer`
- **Login / Session Setup:**
  - [ ] Sign in as `insurer-dev` (`insurer-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`CommercialInsightsView`):** Verify `k >= 5` / `k >= 20` aggregate cohorts render with zero patient references (`—` when below $k$-threshold).
  - [ ] **`/settings`:** Verify `TenantSettingsView` renders read-only facility settings.
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/consent`, `/audit`, or `/users` → falls back to `CommercialInsightsView`; `PATCH /v1/tenant/settings` returns HTTP `403 FORBIDDEN_ROLE`.

#### `role:retailer_enclave_consumer`
- **Login / Session Setup:**
  - [ ] Sign in as `retailer-dev` (`retailer-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`CommercialInsightsView`):** Verify aggregate adoption metrics and `Small-cell suppression enforced server-side`.
  - [ ] **`/settings`:** Inspect settings view.
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/consent`, `/audit`, or `/users` → falls back to `CommercialInsightsView`; `GET /v1/patients` returns HTTP `403 ACCESS_DENIED`.

#### `role:cpg_brand_sponsor`
- **Login / Session Setup:**
  - [ ] Sign in as `cpg-sponsor-dev` (`cpg-sponsor-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`CommercialInsightsView`):** Confirm landing view loads cleanly (empty/alert or aggregate state; `GET /v1/insights/commercial` is restricted to enclave consumers/evaluators/data scientists/privacy lead).
  - [ ] **`/settings`:** Inspect settings view.
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/modes`, `/audit` → falls back to overview; `GET /v1/insights/commercial` and `GET /v1/audit` return HTTP `403 FORBIDDEN_ROLE`.

#### `role:independent_evaluator`
- **Login / Session Setup:**
  - [ ] Sign in as `evaluator-dev` (`evaluator-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/audit` (`AuditLogView`):** Verify read-only audit ledger view renders with DPA s.46 retention notice.
  - [ ] **`/settings`:** Inspect settings view.
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/users`, `/billing`, or `/platform` → falls back to `AuditLogView`; `POST /v1/staff/invite` returns HTTP `403 FORBIDDEN_ROLE`.

#### `role:safety_ethics_board_member`
- **Login / Session Setup:**
  - [ ] Sign in as `ethics-board-dev` (`ethics-board-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/audit` (`AuditLogView`):** Verify safety/audit review workspace renders (`Overview`, `Audit trail`, `Tenant settings`).
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/users`, or `/consent` → falls back to `AuditLogView`; `POST /v1/targets` returns HTTP `403 FORBIDDEN_ROLE`.

---

### 3.4 Domain B — Platform & Governance Roles

#### `role:cto`
- **Login / Session Setup:**
  - [ ] Sign in as `cto-dev` (`cto-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/platform` (`PlatformOverviewView`):** Verify multi-tenant portfolio table and top-bar **Select tenant...** `Combobox` are visible.
  - [ ] **`/audit` (`AuditLogView`):** Verify cross-tenant audit ledger visibility and SHA-256 verification status.
  - [ ] **`/settings` (`TenantSettingsView`):** Update tenant settings and click save (`PATCH /v1/tenant/settings` permitted for `role:cto`).
- **Boundary Check:**
  - [ ] Attempt `POST /v1/auth/switch-tenant` via top-bar `Combobox` → backend enforces `role:platform_operator` only (HTTP `403 FORBIDDEN_TENANT_SWITCH`). Direct `/targets` or `/users` routes fall back to `PlatformOverviewView`.

#### `role:lead_data_scientist`
- **Login / Session Setup:**
  - [ ] Sign in as `data-scientist-dev` (`data-scientist-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`CommercialInsightsView`):** Verify `k >= 5` / `k >= 20` commercial aggregate dashboard loads.
  - [ ] **`/modes` (`HealthModesView`):** Inspect Stage 1 scoring presets and rules.
- **Boundary Check:**
  - [ ] Navigate to `/targets`, `/consent`, `/users`, or `/audit` → falls back to `CommercialInsightsView`; `POST /v1/health-modes` returns HTTP `403 FORBIDDEN_ROLE`.

#### `role:clinical_lead`
- **Login / Session Setup:**
  - [ ] Sign in as `clinical-lead-dev` (`clinical-lead-dev@example.test`, `lic_ok=true`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` (`ClinicianWorkspaceView`):** Verify clinical lead workspace and `/targets` (`PatientTargetsView` read-only unless `role:writing_clinician`).
  - [ ] **`/modes` (`HealthModesView`):** Create/update Stage 1 health mode rules (`POST/PATCH /v1/health-modes`).
  - [ ] **`/users` (`UserManagementView`):** Select a tenant and click **Attest KMPDC Licence** on an unverified clinician (`POST /v1/staff/:id/attest-licence`).
  - [ ] **`/audit` (`AuditLogView`):** Verify audit ledger access.
- **Boundary Check:**
  - [ ] On `/users`, confirm **Provision member** and **Approve W7 Activation** are hidden (dual-control separation); `POST /v1/staff/invite` and `POST /v1/staff/:id/approve` return HTTP `403 FORBIDDEN_ROLE`.

#### `role:catalogue_reviewer`
- **Login / Session Setup:**
  - [ ] Sign in as `catalogue-reviewer-dev` (`catalogue-reviewer-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/audit` (`AuditLogView`):** Verify audit log view and `Tenant settings` nav items.
- **Boundary Check:**
  - [ ] Navigate to `/targets` or `/consent` → falls back to `AuditLogView`; `GET /v1/insights/commercial` returns HTTP `403 FORBIDDEN_ROLE` (walled off from commercial roles per SoD).

#### `role:security_privacy_lead`
- **Login / Session Setup:**
  - [ ] Sign in as `security-lead-dev` (`security-lead-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/platform` (`PlatformOverviewView`):** Verify multi-tenant estate overview (`GET /v1/tenants`).
  - [ ] **`/consent` & `/audit` (`AuditLogView`):** Verify cross-tenant audit trail and SHA-256 verification.
- **Boundary Check:**
  - [ ] Attempt `PATCH /v1/tenant/settings` or `POST /v1/staff/invite` → returns HTTP `403 FORBIDDEN_ROLE`.

#### `role:platform_operator`
- **Login / Session Setup:**
  - [ ] Sign in as `platform-operator-dev` (`platform-operator-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/platform` (`PlatformOverviewView`):** Verify multi-tenant portfolio and switch active tenant via top-bar **Select tenant...** `Combobox` (`POST /v1/auth/switch-tenant`).
  - [ ] **`/users` (`UserManagementView`):** Open **Provision member** → verify cross-tenant selector and expanded `PROVISIONABLE_ROLES`; click **Approve W7 Activation** on a different proposer's invited staff record (after `role:clinical_lead` licence attestation for clinicians).
  - [ ] **`/audit` & `/settings`:** Verify audit ledger and update tenant settings (`PATCH /v1/tenant/settings`).
- **Boundary Check:**
  - [ ] Attempt to approve a W7 staff invitation that you proposed yourself (`proposed_by === actor.user_id`) → returns HTTP `403 FOUR_EYES_VIOLATION`. Attempt to activate an unattested `role:writing_clinician` → returns HTTP `403 LICENCE_ATTESTATION_REQUIRED`. Direct `/targets` or `/billing` routes fall back to `PlatformOverviewView`.

#### `role:key_custodian`
- **Login / Session Setup:**
  - [ ] Sign in as `key-custodian-dev` (`key-custodian-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/audit` (`AuditLogView`):** Verify audit ledger view (`Overview`, `Audit trail`, `Tenant settings`).
- **Boundary Check:**
  - [ ] Navigate to `/platform` or `/users` → falls back to `AuditLogView`; `GET /v1/tenants` and `POST /v1/staff/invite` return HTTP `403 FORBIDDEN_ROLE` (SoD with `role:platform_operator` and `role:cto`).

#### `role:general_counsel`
- **Login / Session Setup:**
  - [ ] Sign in as `general-counsel-dev` (`general-counsel-dev@example.test`) and complete Step-Up MFA.
- **Core Path Verification:**
  - [ ] **`/` & `/audit` (`AuditLogView`):** Verify cross-tenant audit trail and DPA s.46 verification.
  - [ ] **`/consent` (`PatientLinkingConsentView`):** Verify consent oversight tab is reachable in navigation.
- **Boundary Check:**
  - [ ] Navigate to `/users`, `/targets`, or `/platform` → falls back to `AuditLogView`; `POST /v1/patients/crypto-shred` and `POST /v1/consents/revoke` return HTTP `403 FORBIDDEN_ROLE`.

---

## 4. Role-Switching & Reset Protocol

Run this clean-slate reset between every role switch in a single Chrome session to prevent Keycloak SSO or storage bleed:

1. **Sign Out of CAD & BFF:**
   - Click the **Sign out** icon (`LogOut`) in the CAD top bar (`POST /v1/auth/logout` revokes `__Host-ns_sid` server-side and clears `cad_access_token` / `cad_refresh_token` / `ns.oidc.pkce_tx`).
2. **Clear Keycloak SSO Session:**
   - Either open a fresh Chrome **Incognito** window per role, **OR** in Keycloak Admin (`http://localhost:8080/auth/admin/` → realm `nutriscore` → **Sessions**) click **Sign out all sessions**, **OR** clear site cookies for `localhost:8080` / `localhost:8443` in DevTools → **Application → Cookies**.
3. **Clear CAD Web Storage (`localhost:8080` / `localhost:8443`):**
   - DevTools → **Console**:
     ```js
     sessionStorage.clear()
     localStorage.removeItem('ns.prefs')
     localStorage.removeItem('ns_lang')
     ```
4. **Clear Chrome Extension State (When Switching `role:patient` / Shopper Scenarios):**
   - Open `chrome://extensions` → click **Inspect views: service worker** (`background.js`) → run in the Service Worker DevTools **Console**:
     ```js
     await chrome.storage.local.clear()
     await chrome.storage.session.clear()
     indexedDB.deleteDatabase('nut04-nutriscore')
     indexedDB.deleteDatabase('nutriscore-secure-keystore')
     ```
   - On any open `chrome-extension://<id>/*.html` tab, run `localStorage.clear()` and click **Reload** (`↻`) on the extension card in `chrome://extensions`.

---

## 5. Quick Troubleshooting

| Symptom | Root Cause | One-Line Fix |
| --- | --- | --- |
| `npm run build` / `build:ext` fails with `VITE_API_URL must be set to a non-local HTTPS URL` | `scripts/build-ext.mjs` blocks `localhost`/`127.0.0.1` in extension artifacts | Build extension only with `.\bin\nut.ps1 extension`; CAD discovers `localhost` dynamically via `/v1/config/public` |
| CAD login succeeds, then page refresh logs you out | `ns.cad.bff_client` flag defaults to `false` in `src/ui/src/cad/flags.ts` | Run `sessionStorage.setItem('ns_flags', JSON.stringify({'ns.cad.bff_client': true}))` in Console before testing refresh |
| `__Host-ns_sid` cookie missing or `401 UNAUTHORIZED` after PKCE callback | `Secure` / `__Host-` cookie rejected or `api` / `caddy` container not healthy | Use `https://localhost:8443/cad/` (or `http://localhost:8080/cad/`) and verify `docker compose ps` shows `api` + `gateway` healthy |
| `Missing PKCE transaction state` on Keycloak return | Origin mismatch (`8080` vs `8443`) or `sessionStorage` cleared mid-redirect | Start and finish login on the exact same origin (`http://localhost:8080/cad/` or `https://localhost:8443/cad/`) |
| `403 STEP_UP_REQUIRED` on CAD mutations | Session has `acr < 2` or lacks `otp` in `amr` | Complete the `MfaChallenge` screen via Mailpit (`http://localhost:8025/`) or TOTP before calling write endpoints |
| `403 LICENCE_UNVERIFIED` when prescribing targets as `role:writing_clinician` | User attribute `lic_ok` is `false` or not attested | Set `lic_ok=true` on the Keycloak user (or attest via `role:clinical_lead` on `/users`) |
| Extension service worker (`background.js`) shows stale code or `EXTENSION_CONTEXT_INVALIDATED` | Chrome cached old worker after rebuild | Rebuild via `.\bin\nut.ps1 extension`, click **Reload** (`↻`) in `chrome://extensions`, and refresh the retailer tab |
| Badges missing on Naivas / Carrefour / Quickmart | Store is paused (`paused_<retailer>`) or URL is an excluded path (`/login`, `/account`, `/checkout/payment`) | Open extension Popup → click **Resume**, or run `await chrome.storage.local.remove(['paused_all','paused_naivas','paused_carrefour','paused_quickmart'])` |
| `EnvErrorScreen` renders on CAD or Extension | Build lacked `VITE_API_URL`, `VITE_OIDC_ISSUER`, or `VITE_CLINICAL_RETENTION_YEARS` | Rebuild via `.\bin\nut.ps1 ci` or `.\bin\nut.ps1 extension` |
