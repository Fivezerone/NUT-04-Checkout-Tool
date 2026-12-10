# L3 `route-coverage.md` — Entry Point & PEP Coverage Inventory

PEP status legend: `none | legacy | shadow | enforced | public-reviewed`
Audit status legend: `none | allow-only | real-decision`

> **Wave 4 Verification (`npm run check:routes`):** Scanned **101 route branches** across `server.mjs`, `bff/router.mjs`, and `routes/cad-routes.mjs` — **70 PEP-guarded**, **32 Public/Self-session reviewed**, **0 Unguarded** (`--enforce --pep-only` green in CI; 14 legacy inline guards inside dual-guarded BFF/route handlers scheduled for Wave 5 shim removal).
> Note: `server.mjs`, `router.mjs`, and `cad-routes.mjs` all invoke unified `enforce()` / `enforcePdpWithAudit()` in `SHIM-02` `shadow -> enforce` mode backed by `openpolicyagent/opa:1.4.2`.

## 1. `services/api/src/server.mjs`

| Entry Point | Location | Current Guard | Target `resource:action` | Zone | Tier | Consent Gate | PEP Status | Audit Status | Tests |
|---|---|---|---|---|---|---|---|---|---|
| `GET /health`, `/healthz`, `/v1/health` | `server.mjs:106` | Public | Public health probe | — | — | — | `public-reviewed` | `none` | `p0-foundation` |
| `GET /v1/config/public` | `server.mjs:119` | Public | Public OIDC config | — | — | — | `public-reviewed` | `none` | `cad-api-routes` |
| `GET /v1/metrics` | `server.mjs:215` | `resolveActorSession` + `pdp.evaluate('audit_meta','read')` (RB-18) | `org_admin:read` (or internal svc) | admin | meta | — | `enforced` | `none` | `wave1-security` |
| `POST /v1/telemetry/batch` | `server.mjs:238` | Consent check in gateway (no auth/device PEP) | `telemetry_event:create` | 3 | T1 | C2 | `legacy` | `none` | `wp13-gateway-bronze-ingest` |
| `POST /v1/consent/register` | `server.mjs:279` | `resolveActorSession` + `pdp.evaluate('consent','create')` + patient binding (RB-18) | `consent_registry:create` | 2 | meta | — | `enforced` | `none` | `wp13`, `wave1-security` |
| `POST /v1/consent/revoke` | `server.mjs:330` | `resolveActorSession` + `pdp.evaluate('consent','revoke')` + owner/tenant check (RB-18) | `consent_registry:revoke` | 2 | meta | — | `enforced` | `none` | `wp13` |
| `GET /v1/consent/:ref` | `server.mjs:397` | `resolveActorSession` + `pdp.evaluate('consent','read')` + owner check (RB-18) | `consent_registry:read` | 2 | meta | — | `enforced` | `none` | `wp13` |
| `POST /v1/auth/pkce-callback` | `server.mjs:445` | OIDC PKCE exchange + JWT verify (`UNKNOWN_ROLE` fail-closed, RB-12) | Public OIDC callback | 2 | meta | — | `public-reviewed` | `allow-only` | `cad-api-routes`, `wp14` |
| `POST /v1/auth/session` | — | **DELETED (`404 ROUTE_NOT_FOUND`, RB-12)** | Deleted route | — | — | — | `enforced` | `none` | `p0-foundation`, `wave1-security` |
| `POST /v1/auth/logout` | `server.mjs:555` | Cookie session | Session termination | 2 | meta | — | `public-reviewed` | `allow-only` | — |
| `POST /v1/auth/mfa/send-email` | `server.mjs:575` | Session | MFA step-up | 2 | meta | — | `public-reviewed` | `allow-only` | `mfa-totp-email-otp` |
| `POST /bff/auth/mfa/totp/enroll` / `/v1/auth/mfa/totp/enroll` | `server.mjs:665` | Session | MFA step-up | 2 | meta | — | `public-reviewed` | `allow-only` | `mfa-totp-email-otp` |
| `POST /v1/auth/mfa/verify` | `server.mjs:705` | Session | MFA step-up | 2 | meta | — | `public-reviewed` | `allow-only` | `mfa-totp-email-otp` |
| `POST /v1/auth/switch-tenant` | `server.mjs:785` | Inline `super_admin` + MFA | **Eliminate** (or `org_admin:update` under JIT) | admin | meta | — | `legacy` | `allow-only` | `cad-api-routes` |
| `GET /v1/capabilities` | `server.mjs:840` | `resolveActorSession` | `org_admin:read` (self caps) | admin | meta | — | `legacy` | `none` | `wp14-bff-auth-audit` |
| `GET /v1/audit/verify` | `server.mjs:880` | Session only (role check in Wave 2 `T-2.1`) | `audit_log:read` | 2 | meta | — | `legacy` | `none` | `wp14-bff-auth-audit` |
| `GET /v1/patients` | `server.mjs:900` | Clinical roles only (`RB-06`, blocks patient/tenant_admin/auditor) | `identity_vault:read` | 1 | T0 | C1 | `enforced` | `none` | `wave1-security` |
| `GET /v1/events`, `/v1/sync`, `/v1/sync/snapshot` | `server.mjs:975-995` | `resolveActorSession` | `hospital_digest:read` / `org_admin:read` | 1/4 | T0/meta | C1 | `legacy` | `none` | `wp16-realtime-hub` |
| `GET /v1/canary/status`, `/manifest` | `server.mjs:1005-1020` | Public | Public signed flag manifest / status | 2 | meta | — | `public-reviewed` | `none` | `wp18-observability-canary` |
| `POST /v1/canary/evaluate`, `/rollback`, `/cohort` | `server.mjs:1025-1120` | Unconditional `resolveActorSession` + `pdp.evaluate('canary','write')` (RB-18) | `stage1_policy:update` / `org_admin:update` | 2 | config | — | `enforced` | `none` | `wp18`, `wave1-security` |

## 2. `services/api/src/bff/router.mjs`

| Entry Point | Line | Current Guard | Target `resource:action` | Zone | Tier | Consent Gate | PEP Status | Audit Status |
|---|---|---|---|---|---|---|---|---|
| `GET /bff/edge/keys` | 98 | Public | Public JWKS + revocations | 2 | meta | — | `public-reviewed` | `none` |
| `POST /bff/edge/profile-token` | 108 | Patient OIDC session OR single-use `link_code` + DPoP proof (DD-9) + subject-bound C1 | `dietary_profile_token:issue` | 2 | derived | C1 (+C2 opt) | `legacy` | `allow-only` |
| `POST /bff/edge/telemetry` | 156 | Gateway C2 check only | `telemetry_event:create` | 3 | T1 | C2 | `legacy` | `none` |
| `POST /bff/clinical/cia/ingest` | 177 | `pdp.evaluate('clinical_ingestion','write')` | `outcome_record:create` | 1 | T0 | C1 | `legacy` | `none` |
| `POST /bff/clinical/profile/compile` | 215 | `pdp.evaluate('clinical_profile','write')` (RB-04) | `clinical_profile:sign` | 1 | T0 | C1 | `legacy` | `none` |
| `GET/POST /bff/clinical/digest` | 258 | `pdp.evaluate('clinical_digest','read')` | `hospital_digest:read` (or `:export` if fhir) | 4 | T0 | C1 | `legacy` | `none` |
| `POST /bff/clinical/care-logs` | 334 | `pdp.evaluate('care_log','write')` | `care_timelog:create` | 1 | T0 | C1 | `legacy` | `none` |
| `GET /bff/clinical/care-logs` | 357 | `pdp.evaluate('care_log','read')` | `care_timelog:read` | 1 | T0 | C1 | `legacy` | `none` |
| `POST /bff/clinical/adaptation/evaluate` | 375 | `pdp.evaluate('adaptation_proposal','write')` | `clinical_profile:propose` | 1 | T0 | C1 | `legacy` | `none` |
| `POST /bff/clinical/adaptation/decide` | 395 | `pdp.evaluate('adaptation_proposal','write')` | `clinical_profile:approve` | 1 | T0 | C1 | `legacy` | `allow-only` |
| `GET /bff/consent/notices` | 553 | Authenticated session | `consent_registry:read` (notices) | 2 | meta | — | `public-reviewed` | `none` |
| `GET /bff/consent/state` | 559 | `pdp.evaluate('consent','read')` + session subject binding (RB-02) | `consent_registry:read` | 2 | meta | — | `legacy` | `none` |
| `POST /bff/consent/grant` | 590 | `pdp.evaluate('consent','create')` + session subject binding (RB-02) | `consent_registry:create` | 2 | meta | — | `legacy` | `allow-only` |
| `POST /bff/consent/revoke` | 645 | `pdp.evaluate('consent','revoke')` + owner/tenant check (RB-02) | `consent_registry:revoke` | 2 | meta | — | `legacy` | `allow-only` |
| `GET /bff/consent/telemetry` | 708 | `pdp.evaluate('telemetry_viewer','read')` + derived pseudonyms (RB-02) | `telemetry_event:read` | 3 | T1 | — | `legacy` | `none` |
| `POST/GET /bff/consent/dsr` | 750, 792 | `pdp.evaluate('dsr','write'/'read')` + session subject binding (RB-02) | `consent_registry:create` / `:read` | 2 | meta | — | `legacy` | `none` |
| `POST /bff/enclave/t4/outcomes` | 1070 | `enforceRoute('enclave_payer','read')` + server cohort inputs only (RB-07) | `payer_report:read` | 4 | T4 | C3/C4 | `enforced` | `real-decision` |
| `POST /bff/enclave/t5/retail-insights` | 1155 | `enforceRoute('enclave_retail','read')` + server stats only (RB-07) | `retail_report:read` | 4 | T5 | C4 | `enforced` | `real-decision` |
| `POST /bff/catalogue/products` | 1245 | `enforceRoute('nutrition_catalogue','create')` + `P12_WALL` (`UNVERIFIED`) | `nutrition_catalogue:create` | 3 | catalog | — | `enforced` | `real-decision` |
| `POST /bff/catalogue/products/:skuId/review` | 1290 | `enforceRoute('nutrition_catalogue','approve')` + DD-8 dual reviewer | `nutrition_catalogue:approve` | 3 | catalog | — | `enforced` | `real-decision` |
| `POST /bff/sponsorship/slots` | 1353 | `enforceRoute('sponsorship_slot','create')` + S10 fail-closed verified check | `sponsorship_slot:create` | 3 | commercial | — | `enforced` | `real-decision` |
| `POST /bff/sponsorship/slots/:slotId/veto` | 1395 | `enforceRoute('sponsorship_slot','veto')` (`role:clinical_lead` DD-3) | `sponsorship_slot:veto` | 3 | commercial | — | `enforced` | `real-decision` |
| `POST /bff/admin/break-glass/request` | 1450 | `enforceRoute('org_admin','read')` + `<=4h` TTL + DPO/Compliance alert | `org_admin:read` (break-glass) | admin | meta | — | `enforced` | `real-decision` |
| `POST /bff/admin/break-glass/:grantId/approve` | 1530 | `enforceRoute('org_admin','read')` + `FOUR_EYES_VIOLATION` guard | `org_admin:approve` | admin | meta | — | `enforced` | `real-decision` |
| `POST /bff/admin/break-glass/:grantId/review` | 1575 | `enforceRoute('audit_log','read')` (DD-4 post-review) | `audit_log:read` | 2 | meta | — | `enforced` | `real-decision` |
| `POST /bff/admin/key-ceremonies` | 1600 | `enforceRoute('hsm_key','rotate')` (`role:platform_operator`) | `hsm_key:rotate` | admin | meta | — | `enforced` | `real-decision` |
| `POST /bff/admin/key-ceremonies/:id/approve` | 1632 | `enforceRoute('hsm_key','approve')` (`role:key_custodian` seats) | `hsm_key:approve` | admin | meta | — | `enforced` | `real-decision` |
| `POST /bff/admin/key-ceremonies/:id/complete` | 1684 | `enforceRoute('hsm_key','rotate')` + 2-of-3 quorum partition rotation | `hsm_key:rotate` | admin | meta | — | `enforced` | `real-decision` |

## 3. `services/api/src/routes/cad-routes.mjs`

| Entry Point | Line | Current Guard | Target `resource:action` | Zone | Tier | Consent Gate | PEP Status | Audit Status |
|---|---|---|---|---|---|---|---|---|
| `GET /v1/tenants` | 72 | `requireActor()` | `org_admin:read` | admin | meta | — | `legacy` | `none` |
| `GET/PATCH /v1/tenant/settings` | 84 | `requireActor({roles:['super_admin','tenant_admin']})` | `org_admin:read` / `:update` | admin | meta | — | `legacy` | `allow-only` (PATCH) |
| `GET /v1/staff` | 112 | `requireActor({roles:['super_admin','tenant_admin','compliance_auditor']})` | `org_admin:read` | admin | meta | — | `legacy` | `none` |
| `POST /v1/staff/invite` | 123 | `requireActor({roles:['super_admin','tenant_admin']})` | `org_admin:propose` / `:update` (W7) | admin | meta | — | `legacy` | `allow-only` |
| `PATCH /v1/staff/:id` | 166 | `requireActor({roles:['super_admin','tenant_admin']})` | `org_admin:update` (W7; attestation DD-2) | admin | meta | — | `legacy` | `allow-only` |
| `GET /v1/targets` | 196 | `requireActor({roles:[wc,vd,ta,pt]})` (RB-06) | `outcome_record:read` / `clinical_profile:read` | 1 | T0 | C1 | `legacy` | `none` |
| `POST /v1/targets` | 205 | `requireActor({roles:['writing_clinician'], mfa, lic})` | `clinical_profile:create` | 1 | T0 | C1 | `legacy` | `allow-only` |
| `POST /v1/targets/:id/cosign` | 246 | `requireActor({roles:['writing_clinician'], mfa, lic})` (RB-15) | `clinical_profile:approve` | 1 | T0 | C1 | `legacy` | `allow-only` |
| `GET /v1/health-modes` | 283 | `requireActor({roles:[wc,vd,ta]})` | `stage1_policy:read` | 1 | config | — | `legacy` | `none` |
| `POST /v1/health-modes`, `PATCH /v1/health-modes/:id` | 293 | `requireActor({roles:[wc,ta]})` (RB-05) | `stage1_policy:propose` / `:approve` | 1 | config | — | `legacy` | `allow-only` |
| `GET /v1/patient-links` | 321 | `requireActor({roles:[wc,vd,ta,ca]})` | `consent_registry:read` | 2 | meta | — | `legacy` | `none` |
| `POST /v1/patient-links/generate` | 333 | `requireActor({roles:['writing_clinician'], mfa, lic})` | `consent_registry:create` | 2 | meta | — | `legacy` | `allow-only` |
| `POST /v1/consents/revoke` | 360 | `requireActor({roles:[wc,ta,pt]})` | `consent_registry:revoke` | 2 | meta | — | `legacy` | `allow-only` |
| `POST /v1/patients/crypto-shred` | 389 | `requireActor({roles:[wc,ta]})` (RB-05) | `identity_vault:delete` (DPO + dual control) | 1 | T0 | — | `legacy` | `allow-only` |
| `GET /v1/audit` | 420 | `requireActor({roles:[sa,ca,ta,wc]})` (RB-10) | `audit_log:read` | 2 | meta | — | `legacy` | `none` |
| `GET /v1/billing/subscription` | 436 | `requireActor({roles:[sa,ta,ca]})` | `billing_account:read` | admin | meta | — | `legacy` | `none` |
| `POST /v1/billing/stk-push` | 445 | `requireActor({roles:[sa,ta]})` | `billing_account:update` | admin | meta | — | `legacy` | `allow-only` |
| `GET /v1/overview` | 475 | `requireActor()` | `org_admin:read` (role-scoped) | admin | meta | — | `legacy` | `none` |
| `GET /v1/insights/commercial` | 482 | `requireActor({roles:[cs,ta,sa]})` (RB-07) | `retail_report:read` | 4 | T5 | C4 | `legacy` | `none` |
| `GET /v1/insights/dietician` | 501 | `requireActor({roles:[vd,wc]})` (RB-07) | `telemetry_event:read` (relationship + C2) | 4 | T1 | C2 | `legacy` | `none` |

## 4. Extension & New Endpoints Needed in Waves 3–4

- `src/extension/background.js:500-742` (`chrome.runtime.onMessage`: `OPEN_SIDE_PANEL_SWAPS`, `SYNC_CART_NOW`, `CHECK_PRODUCT_SCORE`, `CHECK_PRODUCT_SCORES_BATCH`, `LOG_CART_ADD`, `SYNC_CART_STATE`, `REMOVE_CART_ITEM`, `CART_CLEARED`, `ORDER_PLACED`, `C2_REVOKED`/`token_revoked`): internal extension handlers; must validate sender (`sender.id === chrome.runtime.id`) and never conflate `C2_REVOKED` with C1 DPT deletion (RB-17).
- **New routes (Waves 3–4):** W7 staff provisioning (`/v1/staff/requests`, `/attest`, `/approve`), break-glass (`/v1/break-glass/*`), key ceremonies (`/v1/keys/ceremonies/*`), safety events (`/v1/safety-events/*`), catalogue review & sponsorship (`/v1/catalogue/*`, `/v1/sponsorship/*`), guideline library sign-off (`/v1/guidelines/*`).
