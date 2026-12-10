# NutriScore Platform — Role Composition, Hierarchical Correlation & Access Boundary Blueprint

*Audit date 9 December 2026 · Subject: `NUT-04_Checkout_Tool.rar` (outer archive + nested `src.rar`, 310 files) · Authorities: **[Blueprint]** = Multi-Stakeholder Business Model & Value Exchange Blueprint v1.0; **[Architecture]** = Clinical Data Pipeline, Analytics Engine & Compliance Architecture Strategy (11 Nov 2026)*

---

## 0. Read this first

### 0.1 Verdict

The codebase has **seven roles** (`super_admin`, `tenant_admin`, `writing_clinician`, `viewing_dietician`, `compliance_auditor`, `commercial_stakeholder`, `patient`) plus one unauthenticatable `service` pseudo-role. The two specifications mandate **at least 22 distinct principals** across two domains. Only three of the seven code roles map cleanly to a specification role. Two are **ghost roles** (`super_admin`, and `commercial_stakeholder` as currently conflated). The rest need splitting or tightening.

More important than the role list is how authorization is actually enforced:

1. **Two complete policy engines are dead code.** `shared/authz.ts` (`decide()`, `PERMISSIONS`, `CLEARANCE`, relationship check, break-glass, consent gate, step-up table) and `shared/rbac.ts` (`requireRole`) are imported only by test files. The running API authorizes with inline role arrays (`services/api/src/routes/cad-routes.mjs:30-69`) and a resource-only matrix (`services/api/src/bff/pdp.mjs:5-35`). The treatment-relationship check, break-glass and consent gate in `authz.ts` never run in production paths.
2. **Five Critical defects let a caller cross a boundary the specs declare inviolable** (§0.3, RB-01 to RB-05): an unauthenticated token-mint route, identity-override parameters on consent/telemetry endpoints, an Invariant I5 violation, a read-only role able to sign clinical profiles (Principle P2), and the dead-engine issue above.
3. **Break-glass, dual control, the 2-of-3 Shamir quorum, the Safety & Ethics Board, the Clinical Lead, the Catalogue Reviewer and the CPG/insurer principals do not exist** as roles, tables or workflows. Shamir exists only as a math library.

### 0.2 Evidence limits (state these before relying on any finding)

- This is a **static review**. Nothing was executed. Vitest suites in `ui/src/app/__tests__/` were read, not run.
- The archive contains **no `src/extension/*` (background/content scripts, `manifest.json`) and no `scripts/*.mjs`**, although `package.json` references both (`check:syntax` → `src/extension/content.js`; `check:manifest-permissions`, `check:residency`, `check:cad-security`, `verify:audit` → `scripts/*.mjs`). Extension-side enforcement and the CI gates for T-07/T-14 are therefore **unverified**. T-07 is assessed against `compliance/manifest-permissions.lock.json` only.
- Line numbers are from the extracted tree as uploaded. Where I cite a range, I read it. Where a handler spans lines I cite its opening line.
- **[DD]** marks a **design decision** this blueprint makes to fill a gap the specs leave open. Every [DD] needs named sign-off before build (list in §6.5). Anything without [DD] is anchored to a section of one of the two specifications.

### 0.3 Findings register

| ID | Sev | Finding | Evidence (verified) | Specification breach |
|---|---|---|---|---|
| **RB-01** | Critical | **Token minting needs no authentication, and the consent it checks is not bound to the subject.** `POST /bff/edge/profile-token` is handled *before* `resolveActorSession` runs, takes `patient_uuid` from the body, and checks only that *some* consent record with that `consent_ref` is active for C1. | `bff/router.mjs:108-153` (route) vs `:171` (first actor resolution); `exchange/token-service.mjs:55-60`; `consent-register.mjs` `hasActiveConsent` loads by `consent_ref` only and never compares `patient_ref` | [Architecture §0.3] Zone 2 "services only"; §5.4 PEP at the token service; Principle P3; T-01 |
| **RB-02** | Critical | **Caller-supplied identifiers override the authenticated identity.** `/bff/consent/state` (`patient_ref`), `/bff/consent/telemetry` (`shopper_ref`), `/bff/consent/dsr` GET/POST (`patient_uuid`) accept any identity from the query/body. `/bff/consent/grant` and `/revoke` run for **any role** with no PDP call and no ownership check. A retailer analyst can read a patient's pseudonymous basket history. | `bff/router.mjs:436-447, 449-467, 469-489, 491-500, 502-541` | [Architecture §5.6] "Inference risk… never give T1 telemetry to retailers"; §5.4 enforcement at every dashboard API; [Blueprint §2.3] |
| **RB-03** | Critical | **Invariant I5 is broken, and the consent taxonomy has drifted from the spec.** Revoking *any* purpose adds *every* token JTI of that patient to the revocation list, so withdrawing C3/C4 kills on-device grades (a C1 service). Separately, code defines C3 = "diary" and maps `payer_analytics` to **C4**; the spec defines C3 = per-insurer payer sharing and C4 = aggregate improvement. | `bff/router.mjs:478-482`; `shared/consent.ts:5-20`; `consent-register.mjs:7-13` | [Blueprint §2.5] I5; [Architecture §5.2, §5.4] consent table; "C3 per named insurer, default off, expires 12 months" |
| **RB-04** | Critical | **A read-only role can sign clinical profiles.** The PDP matrix grants resources, not actions, so `viewing_dietician` (which holds `clinical_profile`) passes `write`. The licence gate fires only for `writing_clinician`. The C1 consent check is skipped when the caller omits `consent_ref`. | `bff/pdp.mjs:22-31` (matrix), `:213-221` (licence gate), `bff/router.mjs:215-224` (`requiredPurpose` null without a ref) | [Architecture §0.2] P2 "the clinician is the authority"; §0.4; user brief "only authenticated `writing_clinician` roles can sign" |
| **RB-05** | Critical | **The relationship-aware engine is not wired in, and the live paths disagree with it.** Examples: `tenant_admin` may directly `POST/PATCH /v1/health-modes` at runtime, while `authz.ts` allows only `health_modes:propose` (test `wp05-server-trust` asserts this). `tenant_admin` may list PHI targets and crypto-shred patients. No code path checks a treatment relationship. | `routes/cad-routes.mjs:292-318, 196-203, 389-417`; `shared/authz.ts:130-131, 148-150, 316-344`; imports of `authz`/`rbac` exist only under `__tests__/` | [Architecture §5.6] "role-based plus relationship-based access"; P2 |
| **RB-06** | High | **Tenant-wide PHI listing, including to patients.** `GET /v1/patients` allows `patient` and returns the whole tenant directory masked to `display_name`, `active_targets`. `GET /v1/targets` allows `patient` and `tenant_admin` and returns every target in the tenant (`subject_ref` included). Other patients' potassium/sodium limits reveal diagnoses. | `server.mjs:886-905`; `masks.mjs:30`; `cad-routes.mjs:196-203`; `pg-store.mjs:167-173, 554-570` | [Blueprint §2.5] I2; [Architecture §0.2] P3 |
| **RB-07** | High | **Enclave principals are conflated and ad hoc.** One role, `commercial_stakeholder`, holds both `enclave_retail` and `enclave_payer`, is a *row in a hospital tenant* (`tenant_members`), and can be invited by a hospital `tenant_admin`. `tenants` has no organisation-kind column. Enclave endpoints accept caller-supplied `cohort_records`/`category_stats` and a caller-set `cohort_eligibility_decision` boolean. Hospital roles read T1 telemetry through queries with `cr.tenant_id IS NULL` fallbacks and no k-floor. | `bff/pdp.mjs:32`; `0001_baseline.sql:195-221`; `cad-routes.mjs:138-148`; `bff/router.mjs:543-600`; `pg-store.mjs:590-632` | [Blueprint §2.3] (hospital: none on category demand); §2.5 I4; [Architecture §0.3] Zone 4 "no cross-enclave joins"; §4.5 "fixed reports only, no ad hoc querying" |
| **RB-08** | High | **`super_admin` is an unbounded ghost role.** It provisions any role (including another `super_admin`) with no second approver, reads any tenant's audit entries including `subject_ref`, switches tenant context on MFA alone, verifies clinician licences, and bypasses DB tenant walls on clinical tables. | `cad-routes.mjs:123-164, 166-193, 420-433`; `server.mjs:769-826`; `0006:21-23` (applied to `clinical.patients`, `clinical.nutrition_profiles`, `clinical.care_logs`, `gold.*`), `0001:297-302` | [Architecture §0.3] Zone 1 "platform operators under dual control", "DPO and auditors read-only"; Domain B in user brief |
| **RB-09** | High | **Break-glass, dual control and key custody are absent.** `authz.ts` defines an `emergency` adapter interface and lists `emergency_grants:create` as step-up, but there is no table, route, grant lifecycle or alert transport. Shamir split/combine is a library; `rotateKey()` has no quorum guard; `K_master_retail` and `K_master_payer` are loaded into the **same object** and silently fall back to deterministic dev keys (`sha256("dev-retail-master:"+kid)`) when env vars are unset, even under `NODE_ENV=production`. Compose defaults `ALLOW_STAGE_A_CRYPTO=true`. | `shared/authz.ts:73-80, 205, 316-344`; `crypto/hsm-signer.mjs:45-103, 192-202, 226-231`; `compose.yaml:175-176`; no `emergency`/`quorum`/`custodian` tables in `db/migrations/` | [Architecture §5.3] "separate HSM partitions… 2-of-3 Shamir quorum… no single person can reach both keys"; §5.6 break-glass |
| **RB-10** | High | **Audit entries assert decisions that never happened, and miss decisions that did.** `appendCadAudit` defaults `policy_rule='allow'`, `policy_decision='allow'`, `policy_ver='opa@2026-12'` for routes that never called the PDP. Denials are not logged. Reads of T0 data (targets, patients, patient-links) write nothing. `auditor_scope` is validated in `claims.ts` but **never propagated** into the runtime actor (zero references under `services/api/`), so every `compliance_auditor` can pass `?tenantId=` to `/v1/audit`. `/v1/audit/verify` has no role gate. The row hash covers only `seq, occurred_at, tenant_id, actor, role, action, mutation_type, resource, subject_ref, reason, prev_hash`: **`policy_rule`, `policy_decision`, `policy_ver` and `purpose` sit outside it**, so even truthful decision records could be rewritten without breaking the chain. | `pg-store.mjs:418-480`; `audit/verifier.mjs:28-45`; `cad-routes.mjs:38-46, 420-433`; `server.mjs:867-880`; `shared/claims.ts:118-122` | [Architecture §5.4] "log every read of T0 data… the policy decision (allow or deny)"; T-10 |
| **RB-11** | Medium | **Licence verification is self-attestation.** `tenant_admin` or `super_admin` can set `licence_verified`; that flag later gates every clinical write. | `cad-routes.mjs:166-193`; `pg-store.mjs:148-165` | P2; [DD] independent attester needed |
| **RB-12** | Medium | **Fail-open claim fallbacks.** Unknown role → `patient`; missing tenant → shared all-zero tenant `00000000-0000-0000-0000-000000000000`; UI infers `tenant_admin` as last-resort role; `/v1/auth/session` mints any `appRole` outside production; `claimsFromRequest` and `requireRole` default to **unverified** JWT decoding. | `bff/oidc.mjs:140, 150`; `ui/src/cad/context/AuthContext.tsx:223-230`; `server.mjs:397-423`; `shared/claims.ts:202-206`; `shared/rbac.ts:12-40` | [Architecture §5.4] default deny; P1 applies to *grades*, not identity |
| **RB-13** | Medium | **Revocation and DSR state live in process memory;** care logs carry no minutes, channel or contact timestamp. | `bff/router.mjs:61-74` (`store._bffState`: `revokedJtis`, `dsrRequests`, `careLogs`, `profiles`); `:334-355` | [Architecture §5.4] SLAs, T-08, T-15; [Blueprint §4.1] billing integrity; [Architecture §4.5] contact log "staff identity, date, channel and minutes" |
| **RB-14** | Medium | **Identity infrastructure drift.** One DB role (`nutriscore_app`) serves the API and Keycloak in one database; the seven `svc_*` DB roles are created but never used; `authenticator` has a committed password and is granted `service_role`; PostgREST maps `.app_role` to DB roles that do not exist; Keycloak runs `start-dev` with a default admin password; NetworkPolicies cover only `commercial`, `clinical`, `exchange`, are labelled "never deployed", and define no enclave namespaces; the manifest lock adds `scripting`, `sidePanel`, wildcard hosts and omits the gateway host. | `compose.yaml:64-84, 113-130, 151-155, 175-177`; `0001_baseline.sql:33, 62-72`; `infra/network-policies.yaml:3`; `compliance/manifest-permissions.lock.json:5-13` | [Architecture §0.3] four isolated zones; §5.1 baseline `["storage","alarms"]`, gateway as only egress; T-07, T-14 |
| **RB-15** | Medium | **Co-sign guard mis-mapped.** The Postgres store returns `SELF_COSIGN_FORBIDDEN`; the route tests for `SELF_COSIGN_PROHIBITED` (the in-memory store uses that string). In Postgres mode a self-co-sign attempt falls through to `result.target.subject_ref` and throws a 500 with no audit entry. The DB update itself is refused, so the control holds, but the violation is unlogged. | `pg-store.mjs:221`; `store.mjs:213`; `cad-routes.mjs:259-277` | [Architecture §5.4] log administrator actions |
| **RB-16** | Medium | **Patient paid-tier remnants.** `users.is_premium`, `catalog_premium`, a `payments` table keyed by `user_id`, entitlement JWKS and premium assessment stores. `.env.example` says payments are decommissioned. | `0001_baseline.sql:230, 238-248, 349`; `config/public-keys/entitlement.jwks.json`; `ui/src/app/lib/db/settings.ts:51, 241-256`; `ui/src/app/lib/db/shared.ts:72-80, 116, 228, 254-259` | [Blueprint §5.4] the tool stays free for the patient; §2.5 I3 |

---

## 1. Phase 1 — Codebase discovery and gap audit

### 1.1 Current-state inventory

#### 1.1.1 Where roles are declared (eleven registries, no single source of truth)

| # | Location | Roles listed |
|---|---|---|
| 1 | `shared/claims.ts:4-12` (`CAD_ROLES`) | 7 |
| 2 | `shared/claims.schema.json:15-21` | 7 |
| 3 | `infra/keycloak-realm.json:55-97` (realm roles) | 7 |
| 4 | `db/migrations/0001_baseline.sql:209-213` (`tenant_members.role` CHECK) | 7 |
| 5 | `services/api/src/bff/oidc.mjs:128-136` (`VALID_ROLES`) | 7 |
| 6 | `services/api/src/bff/pdp.mjs:5-35` (`ROLE_ALLOW_MATRIX`) | 7 + `service` |
| 7 | `services/api/src/bff/capabilities.mjs:6-149` (`CAPABILITY_CATALOG`) | 7 |
| 8 | `services/api/src/bff/masks.mjs:7-85` (field allowlists) | 7 |
| 9 | `shared/authz.ts:112-197` (`PERMISSIONS`, `CLEARANCE`) — **tests only** | 7 |
| 10 | `ui/src/cad/navigation.ts:15-20`; `ui/src/cad/components/Navigation.tsx:8-13` | 6 (no `patient`) |
| 11 | `ui/src/cad/views/UserManagementView.tsx:19-30` (provisioning matrix) | 6 |

#### 1.1.2 Enforcement mechanisms actually running

| Mechanism | Location | Dimensions it checks | Runs in production path? |
|---|---|---|---|
| Inline `requireActor({roles, requireMfa, requireLicence})` | `routes/cad-routes.mjs:30-69` | role ∈ list; MFA; `lic_ok` claim | **Yes** (all `/v1/*` CAD routes) |
| `PolicyDecisionPoint.evaluate()` | `bff/pdp.mjs:61-251` | role→**resource** (no action); I4 flag (caller-set); tenant; step-up for 8 action names; licence; consent *if* `requiredPurpose` set; optional OPA sidecar at `OPA_URL` (no `.rego` file ships in the archive) | **Yes**, for `/bff/clinical/*` (except where noted), `/bff/enclave/*`, `/v1/canary/*` only |
| Field masks | `bff/masks.mjs:91-124` | role→field allowlist; k ≥ 20 for `commercial_aggregates` | Yes, `/v1/patients`, `/v1/insights/commercial` |
| Capability catalog | `bff/capabilities.mjs:151-180` | UI affordance only | Advisory (UI) |
| `decide()` ABAC | `shared/authz.ts:262-384` | tenant, RBAC, clearance, treatment relationship, break-glass, licence, consent, step-up | **No** (tests only) |
| `requireRole()` | `shared/rbac.ts:16-72` | role, optional verified claims | **No** (tests only) |
| Postgres RLS | `0001:287-332`, `0005`, `0006:12-25` (`apply_tenant_wall`) | tenant equality, role lists, `super_admin` bypass | Depends on connection role; the API connects as one role (RB-14) |
| Session | `bff/session.mjs:184-205` | non-patient roles need `acr ≥ 2` and `amr ∈ {otp, webauthn, mfa}` | Yes |

#### 1.1.3 Effective runtime privilege per role (what the running code actually permits)

| Code role | Effective privileges (file:line) | Grounded in specs? |
|---|---|---|
| `patient` | Tenant-wide directory and targets list (`server.mjs:886`, `cad-routes.mjs:198`); consent grant/revoke/state/DSR for **any** `patient_ref` (`router.mjs:436-541`); consent revoke in `cad-routes.mjs:360-387`; token route is unauthenticated | Own-record access: yes. Tenant-wide and cross-patient: **no** |
| `writing_clinician` | Create/co-sign targets (`:205-280`); generate patient links (`:333`); compile/sign profile (`router.mjs:215`); ingest (`:177`); adaptation evaluate/decide (`:375-395`); care logs; digest; health-mode upsert; crypto-shred; read tenant audit (`:422`); dietician insights | Core: yes. Tenant-wide reach, audit read, no relationship check: **no** |
| `viewing_dietician` | Directory, targets read, digest, care logs R/W, health modes read, patient links read, T1 insights tenant-wide, **and profile compile/sign (defect)** | Read: yes. Sign and T1 reach: **no** |
| `tenant_admin` | Invite clinician/dietician/commercial staff (`:123-164`); verify licences (`:166`); tenant settings; health-mode upsert; crypto-shred; consent revoke; billing STK; read targets, patient links, audit; commercial aggregates; patient erasure capability | Billing/compliance oversight: partly. Clinical writes, PHI reads, commercial reads: **no** |
| `compliance_auditor` | Tenant or any-tenant audit (scope ignored); staff list; patient links + consents; billing read; consent status; directory metadata | Read-only audit: yes. Billing read and cross-tenant: **no** |
| `commercial_stakeholder` | `/v1/insights/commercial`; `enclave_retail` **and** `enclave_payer` BFF routes; member of a hospital tenant | Retail T5: yes. Payer T4 and hospital-tenant membership: **no** |
| `super_admin` | See RB-08 | **No** |
| `service` | Matrix entry only (`pdp.mjs:34`); no authentication path produces it (`oidc.mjs:128-136` excludes it) | Concept: yes. Implementation: **no** |

#### 1.1.4 Zones, tiers and consent gates as implemented

| Spec element | Where it lives in code | Isolation reality |
|---|---|---|
| Zone 1 Clinical | `clinical.*` tables (`0006`, `0007`), `bff/router.mjs` clinical routes, `cia/*`, signer | Same Node process and same Postgres database as Zones 2–4 |
| Zone 2 Token Exchange | `exchange/token-service.mjs`, `consent-register.mjs`, `crypto/hsm-signer.mjs`, `audit/*` | Same process; routes reachable from the public API |
| Zone 3 Retail edge | `/bff/edge/*`, `telemetry-gateway.mjs`, extension UI | Gateway validates schema, forbidden keys, C2 active; **no device binding enforced at gateway** (DPoP code exists in `shared/dpop.ts`) |
| Zone 4 Enclaves | `analytics/enclave-reports.mjs` (T4: ε, expert cert ref, linkage risk ≤ 0.09; T5: k ≥ 20 and ≥ 10 orders), `gold.*` schema | Logical only. Infra defines no enclave namespaces |
| T0 / T1 | `clinical.*` / `public.telemetry_bronze` (`shopper_ref`) | T1 read by hospital roles (RB-07) |
| T4 / T5 | `buildEnclaveT4PayerReport`, `buildEnclaveT5RetailReport` | Caller-supplied inputs (RB-07) |
| T2 / T3 | Not implemented | Acceptable: spec marks them US-only/optional |
| C1–C4 | `consent-register.mjs`, `shared/consent.ts` | Taxonomy drift (RB-03); no per-insurer recipient binding; no 12-month default expiry |
| Hash-chained audit + Merkle checkpoints | `pg-store.mjs:418-480`, `audit/merkle-anchorer.mjs`, `0006:50-90` (`audit.checkpoints` append-only trigger) | Strong mechanism. Weak semantics (RB-10) |

### 1.2 Codebase vs Blueprint delta matrix

#### 1.2.1 Valid roles (exist in code and in the specifications)

| Code role | Canonical role | Condition for "valid" |
|---|---|---|
| `patient` | `role:patient` | Own-record scope only; consent endpoints bound to session identity |
| `writing_clinician` | `role:writing_clinician` | Relationship-bound; sole holder of `sign` on clinical limits [Architecture §0.2 P2] |
| `viewing_dietician` | `role:clinical_staff_dietitian` (alias `viewing_dietician` for one release) | Read-only on Zone 1; may write care-management contact logs [Architecture §4.5] |
| `tenant_admin` (billing and compliance duties only) | `role:hospital_billing_admin`, `role:hospital_compliance_admin` | Split for separation of duties [Blueprint §4.1]; **clinical reads and writes removed** |
| `compliance_auditor` (tenant scope) | `role:hospital_compliance_admin` (read-only audit) | Scope must be enforced, not just validated |
| `compliance_auditor` (platform scope) | `role:security_privacy_lead` (metadata read-only) | `AUDIT_META` only [Architecture §0.3 Zone 1] |
| `commercial_stakeholder` (retail intent per Keycloak description, `keycloak-realm.json:90-92`) | `role:retailer_enclave_consumer` | T5 fixed reports only; not a hospital-tenant member |
| `service` | `svc:*` family | Needs real authentication (mTLS/SPIFFE or client-credentials) |

#### 1.2.2 Eliminated roles and privileges (decommission list)

| # | Eliminated | Exact locations | Why it violates the specs | Removal / migration instruction |
|---|---|---|---|---|
| G1 | **`super_admin` role** | `shared/claims.ts:5`; `claims.schema.json:15`; `authz.ts:113, 190, 300`; `pdp.mjs:6, 157, 159, 170, 172, 180`; `oidc.mjs:130`; `capabilities.mjs:82, 90, 98, 106, 114, 122, 130`; `masks.mjs:32, 51, 72`; `cad-routes.mjs:75, 87, 114, 118, 125, 150, 168, 175, 422, 428, 438, 447, 484`; `server.mjs:774, 778, 890, 891`; `keycloak-realm.json:55`; `0001:210, 297, 302, 309, 320, 332`; `0004:57`; `0005:15, 20, 24, 28, 32, 40, 44, 132, 304, 311, 336`; `0006:22, 23, 86`; UI: `Navigation.tsx:8, 66`, `navigation.ts:15`, `CadApp.tsx:149`, `AuthContext.tsx:133, 223, 296-297`, `types.ts:6`, `UserManagementView.tsx:19, 59, 63, 70, 182, 188, 475`, `BillingSubscriptionView.tsx:23` | Not a spec role. Spec allows platform operators **only under dual control** and auditors **read-only** [Architecture §0.3]. A standing superuser defeats I2 and Zone 1 custody | Replace with `role:platform_operator` (§2.2) holding **no standing grants**; every action goes through the approval workflow (§3.4 W5). Remove `OR app_role()='super_admin'` from `apply_tenant_wall` (`0006:22-23`) and the policies in `0001`, `0004`, `0005`; add an `iam.role_assignments` migration (§5.3). Re-run `rg -n "super_admin" --glob '!**/__tests__/**'` to zero hits |
| G2 | **`commercial_stakeholder` (as conflated)** | `claims.ts:10`; `claims.schema.json:20`; `authz.ts:166, 195`; `pdp.mjs:32`; `oidc.mjs:135`; `capabilities.mjs:130`; `masks.mjs:33, 52, 56`; `cad-routes.mjs:140, 484`; `server.mjs:891`; `keycloak-realm.json:90`; `0001:212`; UI: `AuthContext.tsx:138`, `CadApp.tsx:154`, `Navigation.tsx:13`, `navigation.ts:20`, `types.ts:11`, `UserManagementView.tsx:24, 26, 30, 375, 383, 389, 467, 468, 503`, `SystemHealthBanner.tsx:42` | Merges retailer (T5), insurer (T4) and implied CPG principals; sits inside hospital tenants; `authz.ts` gives it `catalogue:create/update` (an I3 hazard: no reviewer wall) | Split into `role:retailer_enclave_consumer`, `role:insurer_enclave_consumer`, `role:cpg_brand_sponsor`. Remove `catalogue:update` from all three; add `role:catalogue_reviewer` as sole holder of review-state transitions. Stop `tenant_admin` inviting commercial roles (`cad-routes.mjs:140`) |
| G3 | **`tenant_admin` clinical and commercial privileges** | `cad-routes.mjs:198, 297, 323, 362, 391, 484`; `capabilities.mjs:15, 42, 50, 66, 138, 146`; `0005:131, 172, 208, 216, 220, 244, 248, 274` | Hospital admin may not read PHI targets, author health-mode rules, execute erasure or read retail aggregates [Blueprint §2.3: Hospital ○ on category demand; P2] | Delete `tenant_admin` from those role arrays; health modes: keep `propose` only |
| G4 | **`compliance_auditor` regulator facet** | `keycloak-realm.json:83-88` ("DHA/ODPC/Tenant"); `UserManagementView.tsx:59` (platform auditor provisioning) | Spec defines no standing regulator principal. Regulator access arrives through General Counsel / Security & Privacy Lead as a lawful request, not a login [DD] | Rename Keycloak role; remove the `isPlatformAuditor` branch; platform metadata read goes to `role:security_privacy_lead` |
| G5 | **Patient paid-tier / premium entitlement** | `0001:230, 238-248, 349-357`; `entitlement.jwks.json`; `settings.ts:51, 241-256`; `shared.ts:72-80, 116, 228, 254-259` | [Blueprint §5.4] patient pays nothing; §2.5 I3 money never changes a grade | New migration drops `users.is_premium`, `payments`, `catalog_premium` after confirming no live rows; delete entitlement JWKS and `premium_*` IndexedDB stores (needs a DB version bump) |
| G6 | **Dev session-minting route** | `server.mjs:397-423` (`POST /v1/auth/session`) | Accepts an arbitrary `appRole`; guarded only by `NODE_ENV` | Delete the route; tests mint sessions through a test-only helper |
| G7 | **Fail-open identity defaults** | `oidc.mjs:140` (unknown → `patient`), `:150` (all-zero tenant); `AuthContext.tsx:223-230` (→ `tenant_admin`) | Default-deny [Architecture §5.4] | Reject tokens with unknown role or missing `tenant_id`; UI shows "unauthorised" |
| G8 | **`viewing_dietician` on profile sign** | `pdp.mjs:22-23`; `router.mjs:215-224` | P2 | Action-aware matrix (§5.2) |
| G9 | **`patient` cross-patient reads** | `server.mjs:886-905`; `cad-routes.mjs:198`; `masks.mjs:30` | I2 | Add `WHERE subject_ref = $self` or route through relationship/ownership predicate |
| G10 | **`writing_clinician` and `tenant_admin` tenant-wide audit read** | `cad-routes.mjs:422`; `0001:308` | Auditors are read-only custodians; clinicians see their own actions | Clinicians: own-actor filter only |

#### 1.2.3 Missing roles and mechanisms (implementation list)

| # | Missing | Spec anchor | Notes |
|---|---|---|---|
| M1 | `role:clinical_lead` (guideline library sign-off; clinical veto on sponsored items) | [Architecture §6.3 #4, #5]; [Blueprint §4.3 "clinical team can vet"; §6.2 hospital clinical lead] | No table, route or UI |
| M2 | `role:catalogue_reviewer` with a wall from sales | [Blueprint §2.5 I3; §4.3 verified-claim review: "review team sits behind a wall from sales"] | Review states exist in data (`review_state`); **no actor may legitimately change them** in the API |
| M3 | `role:cpg_brand_sponsor` | [Blueprint §4.3 sponsored-alternative row; §6.3 #5] | Sponsored slots exist as a column (`0007:201`), no owner |
| M4 | `role:insurer_enclave_consumer` | [Blueprint §2.3, §4.2]; [Architecture §4.5] | Currently folded into G2 |
| M5 | `role:independent_evaluator` | [Blueprint §4.2, §6.2, §6.3 #6] | No principal |
| M6 | `role:safety_ethics_board_member` and a `safety_event` store with weekly review | [Blueprint §6.2, §6.4 KPI 9]; [Architecture §3.3 safety cap, §4.2] | Only `canary/controller.mjs` counts "unresolved safety events" |
| M7 | `role:cto`, `role:lead_data_scientist`, `role:general_counsel`, `role:security_privacy_lead` | [Blueprint and Architecture title-page audiences; Architecture §6.3 owners] | No principals |
| M8 | `role:platform_operator` under dual control; break-glass grant lifecycle with alert and review | [Architecture §0.3, §5.6] | `authz.ts` interface only (RB-09) |
| M9 | Three Shamir custodian seats (hospital DPO, platform security lead, independent) with ceremony log | [Architecture §5.3] | Math library only (RB-09) |
| M10 | Treatment-relationship store and predicate | [Architecture §0.3 Zone 1; §5.6] | `patient_links` records clinician but nothing checks it |
| M11 | `svc:*` identities with real authentication; DB roles actually used | [Architecture §0.3 Zone 4 "per-stakeholder service accounts"] | `svc_*` DB roles created, unused (RB-14) |
| M12 | Policy engine in the request path (OPA/Cedar) with shipped policy | [Architecture §5.4] "run a PDP… default deny… PEPs at token service, gateway, every ETL job, export job, dashboard API" | `OPA_URL` hook exists; no `.rego` in archive |
| M13 | CCM/RTM contact-log integrity (staff identity, real-time timestamp, channel, minutes; no auto-credit; one billing practitioner per patient per month) | [Blueprint §4.1] | `care_log` has none of these fields (RB-13) |
| M14 | Organisation kind on tenants (hospital, insurer, retailer, cpg, evaluator, platform) | [Architecture §0.3 Zone 4] | `tenants` has no such column |

---

## 2. Phase 2 — Definitive role composition and responsibilities

### 2.0 Conventions

- Human roles: `role:<slug>`. Machine identities: `svc:<slug>`. The JWT carries one primary `app_role`, plus `org_kind` ∈ {`hospital`, `insurer`, `retailer`, `cpg`, `evaluator`, `independent`, `platform`}, `org_id`, and `tenant_id` (hospital organisations only). `roles[]` exists only for permitted dual-hatting under §2.4. Unknown role, missing `org_kind`, or missing `tenant_id` where required ⇒ **reject**, never default.
- A role is a *ceiling*, not a grant. Every Zone 1 read additionally needs an active treatment relationship (P-02) and every Zone 4 release needs its release gate (P-08, P-09). Permissions are listed as `resource:action` using the policy catalogue in §4.1.
- **Default-deny everywhere.** If a permission is not in this section it does not exist.

### 2.1 Domain A: external application and ecosystem roles (RBAC + relationship-based access)

| Role slug | Org kind | Core responsibilities and permitted actions | Explicit prohibitions | Anchors |
|---|---|---|---|---|
| `role:patient` | hospital (data subject) | Grant and revoke C1, C2, C3 (per named insurer, expires in 12 months), C4 **independently**; view own grades and the telemetry viewer (own T1); delete own telemetry; file DSR (access, rectification, erasure, restriction, portability, objection); report a safety event; read own summary digest; hold the device-bound `Dietary_Profile_Token` | Any read of another patient's record or target; any write to clinical limits; any paid entitlement; any action whose side-effect disables C1 care because C2/C3/C4 was withdrawn (I5) | [Architecture §5.2, §5.4]; [Blueprint §2.5 I5, §5.4] |
| `role:writing_clinician` | hospital | **With** active treatment relationship, verified licence and MFA: create, update and **sign** Clinical_Nutrition_Profile limits and exclusions; run clinic-assisted C1 consent as recorded witness; approve or reject adaptation proposals that change limits; enable auto-weights with explicit bounds; enter care-management contact logs; review the hospital digest and safety events routed to them; read their own audit trail; request a guideline override with reason code | Access without relationship (break-glass read-only only); reading T1 outside their own consenting patients and the hospital enclave; any commercial, sponsorship or catalogue-state action; signing with `lic_ok=false`; co-signing their own target; any export of T0 other than FHIR score Observations to the hospital EHR; any other tenant | [Architecture §0.2 P2, §0.3 Zone 1, §1.2, §3.4, §4.5] |
| `role:clinical_staff_dietitian` | hospital | Read profile, digest and outcomes under treatment relationship; **enter** care-management contact logs (staff identity, date, channel, minutes); **propose** coaching or limit changes for a clinician to sign | Sign or alter limits; approve proposals; guideline library; billing export; T1 outside own consenting patients; any other tenant | [Architecture §4.5, §3.4] |
| `role:hospital_compliance_admin` | hospital | Read-only tenant audit ledger and Merkle verification; hold the daily second-custodian anchor copy (the hospital compliance office); consent registry **metadata** and DSR SLA tracking; export audit evidence; receive break-glass alerts for own tenant; **request** staff provisioning (§3.4 W7) | Any T0 clinical content; any write to audit, billing, profile or consent; approving their own provisioning request; cross-tenant reads | [Architecture §5.4 daily anchor + second custodian]; [Blueprint §4.1 integrity]; [DD] split from billing |
| `role:hospital_billing_admin` | hospital | Read and export contact logs for billing; manage the tenant subscription and payments; see integrity exceptions (one billing practitioner per patient per month; blocked incompatible code combinations) | Create or edit contact logs (separation of creator and biller); any clinical content; audit access; credit time from patient-app telemetry | [Blueprint §4.1 guardrails; §4.5 contact log]; [DD] split from compliance |
| `role:insurer_enclave_consumer` | insurer | Read **fixed** T4 risk-cohort and forecast reports for their own payer enclave after Expert Determination release; member-level only under C3 for that named payer; download signed PDF/CSV | Ad hoc queries; any T0/T1; underwriting, pricing, claims-denial or other adverse use (I4); joining outputs to claims data to re-identify; other payers' enclaves; retailer data; Stage 1 or scoring weights (I1) | [Blueprint §2.3, §2.5 I4, §4.2]; [Architecture §4.5, §5.3] |
| `role:retailer_enclave_consumer` | retailer | Read weekly **T5** category conversion and demand reports (k ≥ 20 shoppers or ≥ 10 orders, opaque segment codes, ε = 1 noise on repeated series); read the shadow revenue ledger for their own retailer; supply catalogue and price/stock feeds that enter at `UNVERIFIED` | T1 or shopper-level data; segment definitions; ad hoc queries; joining platform data to retailer loyalty data; changing a grade or review state; Stage 1 (I1) | [Blueprint §2.3, §2.5]; [Architecture §4.5 release controls, §5.2] |
| `role:cpg_brand_sponsor` | cpg | Configure sponsored-alternative slots **for their own SKUs that already passed Stage 1**, within caps (≤ 1 sponsored in 3, ≤ 3% score margin, budget caps); submit verified-claim evidence; read own slot delivery and accepted-substitution counts at k ≥ 20 | Stage 1 eligibility; scoring weights; grades; review-state transitions (I3); T0/T1; competitor data; reviewer notes; any role in catalogue review | [Blueprint §2.5 I1, I3, §4.3, §6.3 #5]; [Architecture §4.4] |
| `role:independent_evaluator` | evaluator | Per charter: protocol-defined read of the evaluation dataset (matched or delayed-start control), pilot KPIs, shadow-ledger summary; verify audit proofs; deliver the final report | T0 re-binding; writes to any production store; sponsorship; access outside the protocol window; row-level export; unilateral reporting channel to insurer or platform | [Blueprint §4.2, §6.2, §6.3 #6] |
| `role:safety_ethics_board_member` | independent (3 seats: clinician, patient representative, data-protection expert) | Weekly review of **every** safety event on a pseudonymised case view; record disposition; recommend pause or rollback; read KPI 9 and 10 | T0 identity (re-identification only through break-glass W6b); editing limits; sponsorship; catalogue; deleting events | [Blueprint §6.2, §6.4 KPI 9]; [Architecture §3.3] |

### 2.2 Domain B: internal organisational and operational custodians

| Role slug | Entity | Core responsibilities and permitted actions | Explicit prohibitions | Anchors |
|---|---|---|---|---|
| `role:cto` | NutriScore | Approves releases and policy-bundle deployments (with Security & Privacy Lead co-approval); owns service-identity lifecycle (not secrets); reads platform health | T0/T1 access; key custody; standing production shell; approving their own change; holding `platform_operator` or any custodian seat | [Architecture title audience, §6.3]; [DD] release co-approval |
| `role:lead_data_scientist` | NutriScore | Authors scoring, adaptation and segmentation code; runs validation (T-04, T-12) and the 8-week shadow mode; works on pseudonymous (T1) data **inside** enclave workspaces; **requests** T4/T5 release jobs | T0 access; changing clinician limits or exclusions (automation changes weights only); sponsorship write; row-level export from an enclave; releasing an insurer report without Security & Privacy Lead approval | [Architecture §3.4, §3.5, §4.5] |
| `role:clinical_lead` | NutriScore | Signs off guideline library versions (open decision #4) and default block mode (#5); holds the **veto** on sponsored items; escalation point for safety events; attests clinician licence evidence; approves guideline overrides that exceed library bounds | Signing individual patient profiles; any commercial role; T0 beyond case review of an escalated safety event | [Architecture §6.3 #4, #5]; [Blueprint §4.3, §7 R1]; [DD] licence attestation and override approval |
| `role:catalogue_reviewer` | NutriScore (Catalogue Curation Team) | Sets `review_state` (`UNVERIFIED` → `ESTIMATED` → `VERIFIED` → `HIGH_CONFIDENCE`, or `REJECTED`) with evidence; approves catalogue releases for signing | Any commercial role (I3 wall); seeing which brand sponsors or pays; sponsorship slots; T0/T1 | [Blueprint §2.5 I3, §4.3, §7 R1] |
| `role:security_privacy_lead` (DPO function) | NutriScore | Read-only platform audit **metadata**; verify chain and Merkle proofs; DPIA and breach response; DSR oversight; approves T4/T5 release gates; coordinates Expert Determination; may hold custodian seat `custodian:platform_security` | Writing clinical or commercial resources; standing T0 access; being a `platform_operator` | [Architecture §0.3 Zone 1, §5.3, §5.4, §5.6, §6.3 #3, #8] |
| `role:platform_operator` | NutriScore | Operates Zones 2–4 infrastructure through **just-in-time, dual-control sessions**: every privileged session needs a second approver and an expiry; deploys, restores (T-15), onboards organisation records | Standing access; T0/T1 reads outside break-glass; reconstructing key material; writing or deleting audit; approving their own session; remote access from outside Kenya | [Architecture §0.3 Zone 1, §5.5, §5.6] |
| `role:key_custodian` (3 seats) | `custodian:hospital_dpo`, `custodian:platform_security`, `custodian:independent` | Hold exactly one Shamir share each; approve rotation of `K_master_retail` and `K_master_payer` by **2-of-3** quorum; approve emergency re-key | Holding more than one share; acting alone; being `platform_operator` or `cto`; reaching both master keys in one ceremony | [Architecture §5.3] |
| `role:general_counsel` | NutriScore | Controller/processor allocation (#2); contract stack and non-adverse covenant; lawful-request handling for regulators [DD]; legal hold; breach-notification wording | T0/T1; audit write; direct data export | [Architecture §6.3 #2]; [Blueprint §6.3] |

*Non-system principals (no accounts, no data access):* CEO and VP Business Development appear as risk owners (R1, R2) in [Blueprint §7]. They receive the quarterly ranking-log audit as an **export prepared by `role:security_privacy_lead`**. They hold no login to any zone.

### 2.3 Automated service accounts (`svc:*`)

All service identities authenticate with workload identity (mTLS/SPIFFE or client credentials). **A service cannot be invoked by an end-user token.** Each maps to its own DB role; the same `nutriscore_app` login must not serve them all (RB-14).

| Slug | Zone | DB role | Permitted | Prohibited |
|---|---|---|---|---|
| `svc:token_exchange` | 2 | `svc_exchange` | Derive `Shopper_ID`/`Payer_ID` via the signer (never see raw master keys); verify C1 (and C2 if present) **bound to the subject**; mint `Dietary_Profile_Token` (≤ 4096 B, ≤ 30 d, audience- and DPoP-bound); publish revocation list ≤ 1 min | Reading clinical tables beyond the signed semantic projection; holding both master keys in one process; issuing on a consent not bound to the subject; any forbidden claim field |
| `svc:profile_signer` | 1 | `svc_clinical` | Sign a profile version **only** on a request carrying a `writing_clinician` decision with `lic_ok` | Signing anything else; signing weights/limits autonomously |
| `svc:telemetry_gateway` | 3 | `svc_exchange` | Validate schema and forbidden keys; require active C2; rate-limit; fail closed (503) if consent store unreachable; write T1 to the telemetry enclave | Reading profile claims; egress outside Kenya |
| `svc:scoring` | 4 (hospital) | `svc_clinical` (read) / `svc_scoring` (write) | Compute adherence; **propose** adaptations; apply bounded auto-weights only if clinician enabled with bounds | Changing limits or exclusions; reading other enclaves |
| `svc:enclave_hospital`, `svc:enclave_payer`, `svc:enclave_retail` | 4 | `svc_enclave_*` | Each builds only its own fixed report templates from its own store; enforce k ≥ 20, ε, linkage ≤ 0.09, Expert Determination ref | Cross-enclave joins; ad hoc queries; accepting caller-supplied cohorts |
| `svc:etl_pipeline` | 2→4 | `svc_commercial` / `svc_exchange` | Run data-quality gates and normalisation; blind-join inside Zone 2 only | Persisting `patient_uuid` outside Zone 1 |
| `svc:audit_writer`, `svc:audit_anchor` | 2 | `svc_audit_writer` | Append hash-chained entries; daily RFC 3161 anchor and second-custodian copy | Update/delete (trigger-enforced) |
| `svc:consent_pdp` | 2 | — (OPA) | Evaluate policy; write **real** decision records (rule, version, allow/deny) | Allow-by-default |
| `svc:catalogue_signer` | CI | — | Sign a catalogue release only after a `catalogue_reviewer` approval record | Signing without reviewer approval; any sponsorship read |
| `svc:canary` | 2 | — | Evaluate rollout gates; roll back on unresolved safety events | Writing clinical data |

### 2.4 Separation-of-duties matrix (identity cannot hold both; approvers must be different people)

| Role A | Cannot be combined with | Why |
|---|---|---|
| `catalogue_reviewer` | `cpg_brand_sponsor`, `retailer_enclave_consumer`, `insurer_enclave_consumer`, any `svc:` commercial writer | I3: money never changes a grade |
| `cpg_brand_sponsor` | `clinical_lead`, `safety_ethics_board_member` | Sponsorship veto and safety review must be independent |
| `writing_clinician`, `clinical_staff_dietitian` | `hospital_billing_admin` | Creator of a time log must not also be its biller |
| `hospital_compliance_admin` | `writing_clinician`, `hospital_billing_admin` | Auditors must not audit their own actions |
| `platform_operator` | any `key_custodian` seat, `cto` | Dual control must not collapse into one person |
| `key_custodian` seats | each other | One person, one share |
| `independent_evaluator` | any NutriScore internal role, `insurer_enclave_consumer` | Independence of evaluation |
| `safety_ethics_board_member` | `writing_clinician` at the pilot hospital, `clinical_lead` | Review independence |
| **Any dual-control action** | requester = approver | Four-eyes; enforced by policy P-10 |

### 2.5 Mapping from today's roles

| Today | Becomes | Action |
|---|---|---|
| `patient` | `role:patient` | Keep; restrict to own record |
| `writing_clinician` | `role:writing_clinician` | Keep; add relationship binding |
| `viewing_dietician` | `role:clinical_staff_dietitian` | Rename with a one-release alias; remove profile `write` |
| `tenant_admin` | `role:hospital_compliance_admin` and/or `role:hospital_billing_admin` | Split per person; remove clinical, health-mode write, erasure, aggregate reads |
| `compliance_auditor` (tenant) | `role:hospital_compliance_admin` | Scope becomes structural |
| `compliance_auditor` (platform) | `role:security_privacy_lead` | Metadata only |
| `commercial_stakeholder` | `role:retailer_enclave_consumer` (default, matching Keycloak description); new `insurer_enclave_consumer`, `cpg_brand_sponsor` | Move out of hospital tenants |
| `super_admin` | **none**: `role:platform_operator` (JIT) + `role:cto` | Eliminate |
| `service` | `svc:*` | Real authentication |

---

## 3. Phase 3 — Hierarchical correlation and governance topology

### 3.1 Governance topology

The specifications define **decision rights**, not an org chart. The chains below are the decision-rights chains implied by [Architecture §6.3] owners and [Blueprint §6.3, §7]. Solid arrows are "approves or directs"; dashed arrows are "informed or reviews"; the red wall is the clinical/commercial firewall.

```mermaid
flowchart TB
  subgraph EXEC["Business (no data access)"]
    CEO["CEO"]
    VPBD["VP Business Development"]
  end
  subgraph TECH["Technology"]
    CTO["CTO"]
    LDS["Lead Data Scientist"]
    PO["Platform Operator (JIT, dual control)"]
  end
  subgraph CLIN["Clinical authority"]
    CL["Clinical Lead"]
    CAT["Catalogue Reviewer"]
  end
  subgraph HOSP["Hospital tenant"]
    WC["Writing Clinician"]
    CS["Clinical Staff / Dietitian"]
    HC["Compliance Admin"]
    HB["Billing Admin"]
  end
  subgraph ASSURE["Independent assurance"]
    SPL["Security and Privacy Lead / DPO"]
    GC["General Counsel"]
    SB["Safety and Ethics Board (3)"]
    EV["Independent Evaluator"]
    KC["Key Custodians 2-of-3"]
  end
  subgraph COMM["Commercial counterparties"]
    RG["Retailer consumer (T5)"]
    IN["Insurer consumer (T4)"]
    CP["CPG sponsor"]
  end
  CTO --> LDS
  CTO --> PO
  CL --> WC
  WC --> CS
  CL -. "guideline library" .-> LDS
  CL -- "veto on sponsored items" --> CP
  SPL -. "release gates T4/T5" .-> LDS
  SPL -. "audit read-only" .-> HC
  SB -. "weekly safety review" .-> WC
  EV -. "protocol read" .-> IN
  KC -- "rotation quorum" --> PO
  GC -- "contracts and covenant" --> COMM
  VPBD -. "commercial relationships only" .-> COMM
  CEO -. "risk ownership R1" .-> CL
  CAT -. "WALL: no link to sales or sponsors" .- CP
  COMM -. "WALL: no read of Stage 1, T0, T1" .- HOSP
```

### 3.2 Clinical/commercial firewall and zone boundaries

```text
                ┌──────────────── ZONE 1 CLINICAL (Kenya) ────────────────────┐
  Hospital ───► │ Identity_Vault(MPI)  Clinical_Nutrition_Profile  Outcomes    │
  roles         │ Guideline library + weights (STAGE 1: eligibility)           │
  (relationship │ HSM signer (profile versions)                                │
   + licence)   └──────────────┬───────────────────────────────────────────────┘
                               │ signed semantic projection only (no identity, no diagnosis)  [I2]
                ┌──────────────▼──────── ZONE 2 TOKEN EXCHANGE (Kenya) ───────┐
  services      │ K_ret / K_pay (separate HSM partitions, 2-of-3 quorum)       │
  only          │ Consent PDP (C1–C4)  Revocation list  Hash-chained audit     │
                └──────────────┬───────────────────────────────────────────────┘
                               │ Dietary_Profile_Token (ns-profile+jwt, DPoP-bound)
                ┌──────────────▼──────── ZONE 3 RETAIL EDGE ──────────────────┐
  Patient ────► │ MV3 extension: local scoring, STAGE 1 filter on device       │
  device        │ Gateway (T1 pseudonymous telemetry, C2 only)                 │
                └──────────────┬───────────────────────────────────────────────┘
                               │ T1 events (never to retailer, never to brand)
                ┌──────────────▼──────── ZONE 4 ENCLAVES (Kenya, no cross-joins)
                │ Hospital (T0 re-bound) │ Payer (T4) │ Retail (T5, k>=20)     │
                └─────▲──────────────────────▲────────────────▲────────────────┘
   Hospital roles ────┘   Insurer consumer ───┘   Retailer / CPG consumers ─────┘

   STAGE 2 (commercial ranking, <= 3% margin, <= 1 sponsored in 3) runs ONLY on items that already
   passed STAGE 1. No commercial role can read or write STAGE 1, weights, or the guideline library. [I1]
   Catalogue review_state is written only by catalogue_reviewer, who is walled off from sales. [I3]
```

### 3.3 Decision-rights chain

| Decision | Proposer | Approver | Informed or reviewing | Anchor | Code today |
|---|---|---|---|---|---|
| Guideline library version and default block mode | `lead_data_scientist` (draft) | `clinical_lead` | `safety_ethics_board_member` | [Architecture §6.3 #4, #5] | None |
| Patient clinical limits | `svc:scoring` or `clinical_staff_dietitian` (proposal) or `writing_clinician` | `writing_clinician` signs via `svc:profile_signer` | Patient (change log) | [Architecture §0.2 P2, §3.4] | Partly (`router.mjs:215`, defect RB-04) |
| Override beyond library bounds | `writing_clinician` | `clinical_lead` [DD] | `hospital_compliance_admin` | [Architecture §1.2]; [DD] | None |
| Sponsored slot activation | `cpg_brand_sponsor` | `clinical_lead` may veto; Stage 1 untouched | `retailer_enclave_consumer` | [Blueprint §4.3, §6.3 #5] | None |
| Catalogue review state | `catalogue_reviewer` | `catalogue_reviewer` (second reviewer for `HIGH_CONFIDENCE`) [DD] | `lead_data_scientist` | [Blueprint §2.5 I3] | None (no API actor) |
| T4 release (first and on definition change) | `lead_data_scientist` | `security_privacy_lead` after Expert Determination | `general_counsel`, `independent_evaluator` | [Architecture §4.5, §6.3 #3, #8] | Flags in `enclave-reports.mjs`, no approver |
| T5 weekly release | `svc:enclave_retail` | `security_privacy_lead` (template-level, once) | `retailer_enclave_consumer` | [Architecture §4.5] | Gate in code, no approver |
| Master-key rotation | `platform_operator` | **2 of 3** `key_custodian` | `security_privacy_lead` | [Architecture §5.3] | None (RB-09) |
| Break-glass | requester | Dual control (§3.4 W5) | DPO, compliance admin | [Architecture §0.3, §5.6] | None (RB-09) |
| Pause onboarding on safety signal | `safety_ethics_board_member` | `clinical_lead` + `cto` | Hospital clinical lead | [Blueprint §6.5 Gate 1, §6.4 KPI 9] | `canary/controller.mjs` partial |

### 3.4 Escalation and approval workflows

#### W1. Clinical prescription and guideline-override sign-off (`clinical_lead` → `writing_clinician`)

```mermaid
sequenceDiagram
  participant CL as Clinical Lead
  participant LIB as Guideline library (signed)
  participant WC as Writing Clinician
  participant PS as svc:profile_signer
  participant AU as svc:audit_writer
  CL->>LIB: approve version vN (signature, change note)
  LIB->>AU: LIBRARY_VERSION_APPROVED
  WC->>LIB: request proposed constraints for patient
  LIB-->>WC: defaults proposed (not binding)
  WC->>WC: confirm or edit, with reason code if outside bounds
  alt inside library bounds
    WC->>PS: sign profile (relationship, lic_ok, MFA)
  else outside bounds
    WC->>CL: override request with reason
    CL-->>WC: approve or reject
    WC->>PS: sign profile with override reference
  end
  PS->>AU: PROFILE_SIGNED with policy decision and version
  PS-->>WC: new signed version (patient-visible change log)
```

| Step | Control | Policy | Audit event |
|---|---|---|---|
| Sign | `lic_ok`, relationship, `acr ≥ 2`, role = `writing_clinician` **only** | P-02, P-03, P-04 | `PROFILE_SIGNED` |
| Potassium/phosphorus targets | Second clinician co-sign, self-co-sign refused | P-10 | `TARGET_COSIGNED` (denials logged, fixing RB-15) |

#### W2. Dynamic profile adaptation (`svc:scoring` → `writing_clinician`)

```mermaid
sequenceDiagram
  participant SC as svc:scoring
  participant WC as Writing Clinician
  participant PS as svc:profile_signer
  SC->>SC: classify trend and adherence (8-week shadow first)
  alt Improving and high adherence
    SC->>PS: weights only, inside clinician bounds (max 15% per cycle)
    SC-->>WC: informed
  else Plateau with high adherence
    SC->>WC: ClinicianProposal (tighter limits, new constraint, med review)
    WC->>PS: approve and sign, or reject with reason
  else Worsening
    SC->>WC: clinical alert within 7 days
  end
  Note over SC,PS: Medication change freezes the profile until clinician review. Automation never changes limits or exclusions.
```

Policy P-05 rejects any `svc:scoring` request to write `limits` or `exclusions`, and any weight change when `auto_weights.enabled` is false or bounds are absent.

#### W3. Cryptographic key rotation (2-of-3 Shamir quorum)

```mermaid
sequenceDiagram
  participant PO as Platform Operator
  participant SPL as Security and Privacy Lead
  participant K1 as Custodian hospital DPO
  participant K2 as Custodian platform security
  participant K3 as Custodian independent
  participant HSM as HSM partition (K_ret OR K_pay)
  participant AU as svc:audit_writer
  PO->>SPL: rotation ticket (scheduled 90-day epoch or emergency)
  SPL->>AU: ROTATION_OPENED
  K1->>HSM: present share
  K2->>HSM: present share
  Note over K3,HSM: third share optional. K_ret and K_pay are never rotated in one session.
  HSM->>HSM: reconstruct inside HSM only, mint new epoch key
  HSM->>AU: ROTATION_COMPLETED with quorum evidence (custodian ids)
  PO->>PO: activate epoch (signed key manifest)
```

Policy P-11 requires two distinct custodian users from two distinct seats and rejects `rotate` when the requester is any approver. Reconstruction must occur inside the HSM: the current `shamirCombine()` returns plaintext to the caller (`hsm-signer.mjs:76-103`) and must not be callable from application code in production.

#### W4. Safety and ethics incident escalation

```mermaid
sequenceDiagram
  participant GW as Extension / gateway
  participant WC as Writing Clinician
  participant SB as Safety and Ethics Board
  participant CL as Clinical Lead
  participant CTO as CTO
  GW->>WC: Safety Event (hard exclusion bought after warning, score capped at 50)
  WC->>WC: acknowledge and document clinical action
  SB->>SB: weekly review of every event (pseudonymised case view)
  alt unresolved or pattern detected
    SB->>CL: recommend pause or fix
    CL->>CTO: pause onboarding or roll back flag
    CTO->>CTO: canary rollback (isEmergency path)
  end
  SB->>SB: record disposition, KPI 9 and 10 updated
```

#### W5. Break-glass access (Zone 1 and Zone 2)

```mermaid
sequenceDiagram
  participant R as Requester
  participant A as Approver (second person)
  participant PDP as svc:consent_pdp
  participant AU as svc:audit_writer
  participant DPO as DPO and hospital compliance admin
  R->>PDP: access request (no relationship) with reason
  PDP->>A: approval required (dual control)
  A-->>PDP: approve (not the requester)
  PDP-->>R: time-boxed READ-ONLY grant
  PDP->>AU: BREAK_GLASS_GRANTED (mandatory)
  PDP->>DPO: real-time alert
  R->>R: read under session recording
  DPO->>DPO: post-access review, outcome logged
```

Two variants: **(a)** clinician without relationship, read-only, limited to that patient, approver is a second clinician at the same tenant; **(b)** platform operator to Zone 1/2, approver is a second `platform_operator` or `security_privacy_lead`, no custody of keys. Time boxes and review deadlines are [DD] (proposed: ≤ 4 h grant, review ≤ 24 h).

#### W6. Catalogue review and sponsorship veto

| Step | Actor | Control |
|---|---|---|
| Submit nutrition evidence | `cpg_brand_sponsor` or `retailer_enclave_consumer` | Record enters at `UNVERIFIED`; submitter cannot change state |
| Review | `catalogue_reviewer` | Flat fee independent of outcome; reviewer cannot see sponsorship status |
| Release | `svc:catalogue_signer` | Signs only with a reviewer approval record |
| Sponsored slot | `cpg_brand_sponsor` proposes, `clinical_lead` may veto | Slot applies only to Stage 1-eligible SKUs; ≤ 1 in 3; ≤ 3% margin |

#### W7. Staff provisioning and licence attestation [DD]

`hospital_compliance_admin` requests → `clinical_lead` attests licence evidence for clinicians → `platform_operator` executes under dual control → SoD check (§2.4) → role active. This replaces `tenant_admin`/`super_admin` self-service (RB-08, RB-11). **Decision needed:** if hospitals must provision their own staff, amend the specifications to add `role:hospital_access_admin` rather than reuse compliance or billing roles.

---

## 4. Phase 4 — Granular access boundary and privacy-tier matrix (RBAC + ABAC)

### 4.1 Policy resource catalogue

| ID | Resource slug | Spec resource | Zone | Tier | Consent gate | Writer of record |
|---|---|---|---|---|---|---|
| R01 | `identity_vault` | Identity_Vault (MPI) | 1 | T0 | C1 | Hospital clinical staff |
| R02 | `clinical_profile` | Clinical_Nutrition_Profile | 1 | T0 | C1 | `writing_clinician` (sign) |
| R03 | `outcome_record` | Outcome_Record | 1 | T0 | C1 | Hospital clinical staff / FHIR ingest |
| R04 | `stage1_policy` | Guideline library, scoring weights, Stage 1 eligibility filter | 1 | config | — | `clinical_lead` (library), clinician (patient limits) |
| R05 | `dietary_profile_token` | Dietary_Profile_Token | 2 | derived | C1 (+C2 for telemetry flag) | `svc:token_exchange` |
| R06 | `hsm_key` | HSM signing keys, `K_ret`, `K_pay` | 2 | secret | — | Custodian quorum |
| R07 | `consent_registry` | Consent receipts C1–C4, DSR | 2 (mirrored Z1) | T0 meta | — | Patient; clinic-assisted by witness |
| R08 | `nutrition_catalogue` | Nutrition_Catalogue and review states | 3 (signed delta) | public/non-personal | — | `catalogue_reviewer` (state) |
| R09 | `sponsorship_slot` | Commercial_Sponsorship_Slots (Stage 2) | 4 commercial | non-personal | — | `cpg_brand_sponsor` |
| R10 | `telemetry_event` | Telemetry_Events | 3 → 4 | T1 | C2 | `svc:telemetry_gateway` |
| R11 | `shadow_revenue_ledger` | Shadow_Revenue_Ledger | 4 retail | non-personal | — | `svc:enclave_retail` |
| R12 | `audit_log` | Immutable_Merkle_Audit_Log | 2 | meta | — | `svc:audit_writer` only |
| R13 | `care_timelog` | Care-management contact log | 1 | T0 | C1 | Clinical staff identity |
| R14 | `hospital_digest` | Hospital weekly digest | 4 hospital | T0 re-bound | C1 (+C2 for intake) | `svc:enclave_hospital` |
| R15 | `payer_report` | Insurer risk cohort report | 4 payer | T4 | C3 (member-level), C4 (cohort) | `svc:enclave_payer` |
| R16 | `retail_report` | Retail category report | 4 retail | T5 | C4 | `svc:enclave_retail` |
| R17 | `safety_event` | Safety Event | 1/4 | T0 / pseudonymised | C1 | Gateway, clinician |
| R18 | `org_admin` | Roster, settings, organisation registry | admin | meta | — | `platform_operator` (dual control) |
| R19 | `billing_account` | Subscription and payments | admin | meta | — | `hospital_billing_admin` |

### 4.2 ABAC predicates (referenced by ID in every matrix)

| ID | Predicate | Enforced where |
|---|---|---|
| **P-01** | **Scope.** Hospital roles: `actor.tenant_id == resource.tenant_id`. Enclave consumers: `actor.org_id == resource.org_id`. No cross-organisation read | PDP + DB (`org_id`/`tenant_id` RLS without role bypass) |
| **P-02** | **Treatment relationship.** Active `iam.treatment_relationships` row for (actor, patient); `can_write` for writes. Else deny unless P-18 | PDP input `relationship` |
| **P-03** | **Licence.** `sign`/`approve` on clinical limits requires role `writing_clinician` **and** attested `lic_ok` | PDP |
| **P-04** | **Step-up.** Non-patient roles: `acr ≥ 2` and `amr ∋ {otp, webauthn, mfa}` | PDP + session |
| **P-05** | **Automation bounds.** `svc:scoring` may change weights only, only when `auto_weights.enabled` with bounds, never limits or exclusions | PDP |
| **P-06** | **Consent gate.** Required purpose per resource (§4.1); the consent record's `patient_ref` equals the subject and its `recipients` include the caller's enclave; C3 per named payer, expires ≤ 12 months | PDP + `svc:token_exchange` |
| **P-07** | **Clinical-commercial firewall (I1).** Commercial roles never touch R02, R04, R05, R10; Stage 2 inputs are limited to SKUs already eligible in Stage 1 | PDP + recommender |
| **P-08** | **T5 release.** Fixed template; suppress cells with k < 20 shoppers or < 10 orders; opaque segment codes; ε = 1 noise on repeated series | `svc:enclave_retail` |
| **P-09** | **T4 release.** Valid Expert Determination reference; linkage risk ≤ 0.09; member-level only with C3 for that named payer | `svc:enclave_payer` |
| **P-10** | **Four-eyes.** Approver ≠ requester; co-signer ≠ author | PDP |
| **P-11** | **Quorum.** Two distinct custodian users from two distinct seats; reconstruction inside the HSM only | HSM + PDP |
| **P-12** | **Wall (I3).** `catalogue_reviewer` has no commercial role and no read of sponsorship; no commercial role writes `review_state` | Role-assignment constraint + PDP |
| **P-13** | **Non-adverse use (I4).** Only `read` of fixed report IDs; no `query`; purposes `underwriting`, `pricing`, `claims_denial`, `credit` denied | PDP |
| **P-14** | **Independent revocation (I5).** Revoking C2/C3/C4 must not revoke tokens or any C1-based care access | `consent_registry` handler + PDP |
| **P-15** | **Residency.** Zone 1–4 requests only from `network.region == "KE"`; remote foreign support denied by default | PDP + network |
| **P-16** | **Billing integrity.** `care_timelog:create` by clinical staff with `contact.staff_id == actor.user_id`, real-time timestamp, `source ≠ patient_app_telemetry`; one billing practitioner per patient per month | PDP + DB constraint |
| **P-17** | **Audit every decision.** Every allow and deny, and every T0 read, writes a hash-chained entry with the **actual** rule and policy version; a T0 read fails closed if the audit write fails | PEP middleware |
| **P-18** | **Break-glass.** Read-only, reason, dual approval, time-boxed, alert, post-review | PDP + `iam.break_glass_grants` |
| **P-19** | **Protocol window.** Evaluator access only inside the signed protocol window and dataset | PDP |

### 4.3 Permission matrix A: Domain A roles × resources

**Legend:** `C` create · `R` read · `U` update · `D` erase (crypto-shred) · `S` sign · `X` export · `P` propose · `A` approve or decide · `V` revoke or veto · `I` issue · `—` none · `¹` own subject only · `◐Pxx` conditional on the named predicates. Every non-`—` cell also requires P-01, P-04 (non-patient), P-15 and P-17.

| Resource | PT patient | WC writing clinician | CS clinical staff / dietitian | HC compliance admin | HB billing admin | IN insurer consumer | RG retailer consumer | CP CPG sponsor | EV evaluator | SB safety board |
|---|---|---|---|---|---|---|---|---|---|---|
| R01 identity_vault | R¹ | C R U ◐P02 | R ◐P02 | — | — | — | — | — | — | — |
| R02 clinical_profile | R¹ | C R U S A ◐P02 P03 | R P ◐P02 | — | — | — | — | — | — | — |
| R03 outcome_record | R¹ | C R U ◐P02 | R ◐P02 | — | — | — | — | — | — | — |
| R04 stage1_policy | — | R P | R | — | — | — | — | — | — | R |
| R05 dietary_profile_token | R¹ V¹ ◐P14 | — | — | — | — | — | — | — | — | — |
| R06 hsm_key | — | — | — | — | — | — | — | — | — | — |
| R07 consent_registry | C R V¹ ◐P14 | C ◐P02 (witness) · R ◐P02 | R ◐P02 | R (metadata) X | — | R ◐P06 (C3 naming that payer) | — | — | — | — |
| R08 nutrition_catalogue | R | R | R | — | — | — | C R (feed, `UNVERIFIED` only) | C R (own SKUs, evidence) | R | R |
| R09 sponsorship_slot | R (label) | — | — | — | — | — | R (own retailer) | C R U ◐P07 P12 | R | R |
| R10 telemetry_event | R¹ D¹ | R ◐P02 P06(C2) hospital enclave | R ◐P02 P06(C2) | — | — | — | — | — | — | — |
| R11 shadow_revenue_ledger | — | — | — | — | — | — | R X (own) | — | R | — |
| R12 audit_log | R¹ ◐ | R¹ (own actions) | R¹ (own actions) | R X ◐P01 | — | — | — | — | R ◐P19 | R ◐ (safety-linked) |
| R13 care_timelog | — | C R ◐P16 | C R ◐P16 | R | R X (no C/U) | — | — | — | — | — |
| R14 hospital_digest | R¹ | R X (FHIR scores) ◐P02 | R ◐P02 | — | — | — | — | — | — | R ◐ (pseudonymised) |
| R15 payer_report | — | — | — | — | — | R X ◐P09 P13 | — | — | R ◐P19 | — |
| R16 retail_report | — | — | — | — | — | — | R X ◐P08 P13 | — | R ◐P19 | — |
| R17 safety_event | C R¹ | C R ◐P02 | C R ◐P02 | R (counts) | — | — | — | — | R (summary) | R A |
| R18 org_admin | — | — | — | P R (request provisioning) | R (own org) | — | — | — | — | — |
| R19 billing_account | — | — | — | R | R U X | — | — | — | — | — |

### 4.4 Permission matrix B: Domain B roles × resources

| Resource | CTO | LDS lead data scientist | CL clinical lead | CC catalogue reviewer | SPL security and privacy lead | PO platform operator | KC key custodian | GC general counsel |
|---|---|---|---|---|---|---|---|---|
| R01 identity_vault | — | — | — | — | R ◐P18 (DSR/DPIA) | R ◐P18 | — | — |
| R02 clinical_profile | — | — | R ◐P18 (escalated case) | — | R ◐P18 | R ◐P18 | — | — |
| R03 outcome_record | — | — | — | — | R ◐P18 | R ◐P18 | — | — |
| R04 stage1_policy | R | R P | R A S | — | R | — | — | — |
| R05 dietary_profile_token | — | — | — | — | R (claims schema, T-01) | — | — | — |
| R06 hsm_key | R (metadata) | — | — | — | R (metadata) | P (`rotate`, effective only with quorum attached) ◐P10 P11 | A ◐P11 | — |
| R07 consent_registry | — | — | — | — | R X | — | — | R (metadata) |
| R08 nutrition_catalogue | R | R | R | C R U A | R | — | — | — |
| R09 sponsorship_slot | — | R | V R | — (wall, P-12) | R X (quarterly ranking-log audit) | — | — | R |
| R10 telemetry_event | — | R ◐P01 P06 (enclave workspace, no export) | — | — | R ◐P01 | — | — | — |
| R11 shadow_revenue_ledger | — | R | — | — | R | — | — | R |
| R12 audit_log | R (verifier ops) | — | R (own approvals) | R (own) | R X | R (own sessions) | R (own ceremonies) | R X ◐ (lawful request) |
| R13 care_timelog | — | — | — | — | — | — | — | — |
| R14 hospital_digest | — | R ◐ (pseudonymised, shadow compare) | R (aggregate) | — | — | — | — | — |
| R15 payer_report | — | P (release request) | — | — | A ◐P09 | — | — | R |
| R16 retail_report | — | P | — | — | A ◐P08 | — | — | — |
| R17 safety_event | R (pseudonymised, ops) | — | R A | — | R | — | — | — |
| R18 org_admin | U (platform config only) | — | — | — | R | U ◐P10 (org registry, onboarding) | — | R (contract metadata) |
| R19 billing_account | — | — | — | — | — | — | — | — |

### 4.5 Service-account permissions (default-deny; only these `resource:action` pairs)

| Service | Permitted pairs |
|---|---|
| `svc:token_exchange` | `dietary_profile_token:issue` ◐P06, `dietary_profile_token:revoke` (system-initiated by P-14 rules only), `hsm_key:derive` (via signer, no export), `audit_log:append` (via `svc:audit_writer`) |
| `svc:profile_signer` | `clinical_profile:sign` ◐P03 P10 (requires `writing_clinician` decision reference) |
| `svc:telemetry_gateway` | `telemetry_event:create` ◐P06(C2), `consent_registry:read` (status only) |
| `svc:scoring` | `hospital_digest:create`, `clinical_profile:propose`, `stage1_policy:read`, weights update ◐P05 |
| `svc:enclave_hospital` | `hospital_digest:create`, `telemetry_event:read` ◐P02 P06 |
| `svc:enclave_payer` | `payer_report:create` ◐P09 P13 |
| `svc:enclave_retail` | `retail_report:create` ◐P08, `shadow_revenue_ledger:create` |
| `svc:audit_writer` | `audit_log:append` only; update and delete denied by trigger and grants |
| `svc:audit_anchor` | `audit_log:read`, `audit_log:anchor` (daily RFC 3161 and second-custodian copy) |
| `svc:consent_pdp` | `consent_registry:read`, decision-record append |
| `svc:catalogue_signer` | `nutrition_catalogue:sign` only with a `catalogue_reviewer` approval reference (P-12) |
| `svc:etl_pipeline`, `svc:canary` | Pipeline-scoped reads of non-personal and T1 pseudonymous data in Zones 2–4; no T0 |

### 4.6 Trust-zone, privacy-tier and consent reach by role

| Role | Z1 Clinical | Z2 Exchange | Z3 Edge | Z4 Enclave | Highest tier reachable | Consent gates that must hold |
|---|---|---|---|---|---|---|
| `patient` | own | — | own device | own digest | T0 (own) | Grants C1–C4; none required to read own |
| `writing_clinician` | ◐P02 | — | — | hospital ◐P02 | T0 | C1; C2 for T1 |
| `clinical_staff_dietitian` | ◐P02 (read) | — | — | hospital ◐P02 | T0 (read) | C1; C2 for T1 |
| `hospital_compliance_admin` | metadata only | audit (tenant) | — | — | Metadata | None |
| `hospital_billing_admin` | contact-log billing view (pseudonym, no clinical) | — | — | — | Admin metadata | None |
| `insurer_enclave_consumer` | — | — | — | payer | T4 | C3 per named payer (member-level); C4 (cohort) |
| `retailer_enclave_consumer` | — | — | — | retail | T5 | C4 |
| `cpg_brand_sponsor` | — | — | — | retail sponsor slice | T5 counts | C4 |
| `independent_evaluator` | — | audit proofs | — | evaluator workspace | T4 | C3/C4 as in protocol |
| `safety_ethics_board_member` | case view (pseudonymised) | audit | — | hospital (pseudonymised) | T1 | C1 |
| `cto` | — | — | — | — | None | — |
| `lead_data_scientist` | — | — | — | enclave workspace | T1 inside enclave | C2 |
| `clinical_lead` | ◐P18 | — | — | aggregate | T0 (break-glass only) | C1 |
| `catalogue_reviewer` | — | — | — | — | Non-personal | — |
| `security_privacy_lead` | ◐P18 | audit meta | — | gate review | Metadata (T0 by P-18) | — |
| `platform_operator` | ◐P18 | JIT dual control | JIT | JIT | None standing | — |
| `key_custodian` | — | HSM ceremony only | — | — | Key shares | — |
| `general_counsel` | — | audit (lawful request) | — | — | Metadata | — |

---

## 5. Phase 5 — Actionable refactoring and policy specification

### 5.0 What ships with this blueprint (and how it was checked)

| Artifact | Purpose | Verification performed |
|---|---|---|
| `policy/authz.rego` | Default-deny OPA policy implementing predicates P-01 to P-19 | `opa check` clean; **55/55** `opa test` cases pass on OPA 1.4.2 |
| `policy/sod.rego` | Separation-of-duties pair constraints (§2.4) | Covered by the same suite |
| `policy/data.json` | `data.nutriscore.permissions`: role → `resource:action`, generated from the §4.3–4.5 matrices | Loaded by the test suite |
| `policy/authz_test.rego` | 55 tests, including **one rule-specific assertion per predicate** so a rule that silently never fires is caught | Run as above |
| `policy-middleware.mjs` | The single PEP for `services/api/src/bff/` (OPA client, real decision audit, fail-closed) | `node --check` clean; OPA result shape confirmed against the client contract |
| `0010_zero_trust_roles.sql` | Org kind, role registry, SoD trigger, treatment relationships, break-glass, key ceremonies, persisted revocations, tenant-wall fix | Parsed with the Postgres parser (26 statements). **Not executed against a database** |

**A Rego pitfall found and fixed during verification.** `not x in y` does not parse as `not (x in y)` in Rego; it silently made the P-18 rule never fire. Every such expression was replaced by a named helper rule (`view_masked`, `is_reviewer`, …) and each predicate now has a test asserting its rule ID appears in `deny`. Keep the comment at the top of the helper block; reviewers will rewrite it otherwise.

### 5.1 Declarative policy

#### 5.1.1 Input contract (what every PEP call must send; the middleware builds it)

| Field | Source | Never taken from |
|---|---|---|
| `actor.{user_id, app_role, roles, tenant_id, org_id, org_kind, acr, amr, lic_ok}` | Verified token claims | Request body or query |
| `resource`, `action`, `zone` | Route definition (`ZONE_OF`) | Caller |
| `resource_scope.{tenant_id, org_id}` | The resource row being touched | Caller |
| `patient_ref`, `subject_is_actor` | Server-resolved subject | Body/query (RB-02) |
| `relationship.{active, can_write}` | `clinical.treatment_relationships` | Caller |
| `consent.records[]` | `ConsentRegisterService.recordsFor(patient, purpose)` | Caller |
| `break_glass`, `approvals[]` | `iam.break_glass_grants`, approval records | Caller |
| `release.{template_fixed, min_cell_shoppers, min_cell_orders, expert_cert_ref, linkage_risk}` | Enclave job output, computed | Caller-supplied cohort (RB-07) |
| `network.region` | Edge/gateway header injected by trusted proxy | Client |

#### 5.1.2 Predicate → rule map and the invariant each enforces

| Predicate | Rego rule ID(s) | Invariant / requirement |
|---|---|---|
| P-01 | `P01_SCOPE`, `P01_SCOPE_MISSING`, `P01_OWN_RECORD` | Tenant/org isolation; fail closed if scope omitted |
| P-02 | `P02_NO_RELATIONSHIP`, `P02_READ_ONLY_RELATIONSHIP` | Relationship-based access [Architecture §5.6] |
| P-03 | `P03_CLINICAL_AUTHORITY`, `P03_LICENCE` | **P2**: only a licensed `writing_clinician` decision signs limits |
| P-04 | `P04_STEP_UP` | MFA for all non-patient roles |
| P-05 | `P05_AUTOMATION_BOUNDS` | Automation changes weights only, inside clinician bounds [Architecture §3.4] |
| P-06 | `P06_CONSENT` | Consent bound to subject and, for C3, to named recipient; **closes RB-01** |
| P-07 | `P07_FIREWALL` | **I1** eligibility before ranking; **I2** zero clinical leakage |
| P-08 | `P08_K_ANONYMITY` | **T5**: k ≥ 20, ≥ 10 orders, fixed template |
| P-09 | `P09_EXPERT_DETERMINATION` | **T4**: Expert Determination, linkage ≤ 0.09 |
| P-10 | `P10_FOUR_EYES`, `P10_COSIGN` | Dual control; co-signer ≠ author |
| P-11 | `P11_QUORUM` | 2-of-3 custodian quorum [Architecture §5.3] |
| P-12 | `P12_WALL` | **I3** money never changes a grade |
| P-13 | `P13_NON_ADVERSE` | **I4** fixed non-adverse reports only |
| P-14 | `P14_INDEPENDENT_REVOCATION` | **I5**; **closes RB-03** |
| P-15 | `P15_RESIDENCY` | Kenya Data Protection Act 2019 / ODPC cross-border guidance [Architecture §5.5] |
| P-16 | `P16_BILLING_INTEGRITY` | CCM/RTM integrity [Blueprint §4.1] |
| P-17 | Obligations `AUDIT_DECISION`, `AUDIT_T0_READ_FAIL_CLOSED`, `ALERT_DPO_AND_COMPLIANCE_ADMIN` | Real decision in the ledger [Architecture §5.4] |
| P-18 | `P18_BREAK_GLASS_REQUIRED`, `P18_BREAK_GLASS_READ_ONLY` | Break-glass; masked views for non-clinical T0 access |
| P-19 | `P19_PROTOCOL_WINDOW` | Evaluator independence |

#### 5.1.3 Core of the policy (excerpt; full file is `policy/authz.rego`)

```rego
package nutriscore.authz
import rego.v1

default allow := false
policy_ver := "nutriscore-rbac@2026-12-09"

actor_roles := {input.actor.app_role} | {r | some r in object.get(input.actor, "roles", [])}
perm := sprintf("%s:%s", [input.resource, input.action])

role_allows if {
	some r in actor_roles
	perm in data.nutriscore.permissions[r]
}

deny contains {"rule": "NO_PERMISSION", "reason": sprintf("no role grants %s", [perm])} if not role_allows

# P-03  only a licensed writing_clinician decision can sign limits (Principle P2)
clinician_decision if {
	"role:writing_clinician" in actor_roles
	input.actor.lic_ok
}
clinician_decision if {
	"svc:profile_signer" in actor_roles
	input.decision.role == "role:writing_clinician"
	input.decision.lic_ok
}
deny contains {"rule": "P03_CLINICAL_AUTHORITY", "reason": "signing limits requires a licensed writing_clinician decision"} if {
	input.resource == "clinical_profile"
	input.action == "sign"
	not clinician_decision
}

# P-06  consent must be active, for the right purpose, and bound to THIS subject (and recipient for C3)
consent_ok if {
	some c in input.consent.records
	c.purpose == required_purpose
	c.active == true
	c.patient_ref == input.patient_ref
	recipient_ok(c)
}

# P-14  independent revocation (I5)
deny contains {"rule": "P14_INDEPENDENT_REVOCATION", "reason": "revoking C2, C3 or C4 must not revoke C1 care tokens"} if {
	input.resource == "dietary_profile_token"
	input.action == "revoke"
	input.cause_purpose in {"C2", "C3", "C4"}
}

# P-11  2-of-3 custodian quorum, requester must not be a custodian
quorum_ok if {
	count(custodian_users) >= 2
	count(custodian_seats) >= 2
	not requester_is_custodian
}

allow if count(deny) == 0
```

Load with `opa run --server -b policy/` and set `OPA_URL`. The existing `PolicyDecisionPoint` already calls `POST {OPA_URL}/v1/data/nutriscore/authz`; the result keys (`allow`, `rule`, `reason`, `policy_ver`, plus `obligations`) match what it reads.

#### 5.1.4 Native middleware (the codebase's own RBAC/ABAC layer)

`policy-middleware.mjs` replaces every inline `requireActor({roles:[…]})` array and every `pdp.evaluate()` call site. Usage in `cad-routes.mjs`:

```js
// BEFORE (cad-routes.mjs:196-203): any of 3 roles, whole tenant, nothing logged
const actor = await requireActor(req, res, { roles: ['writing_clinician','viewing_dietician','patient','tenant_admin'] })

// AFTER: one call decides, audits the real decision, and scopes the query to the subject
const actor = await ctx.resolveActor(req, res)
if (!actor) return true
const subjects = await relationships.patientsFor(actor)           // treatment relationships, or [actor.user_id] for a patient
await enforce({ actor, req, resource: 'outcome_record', action: 'read', tenantId: actor.tenant_id, patientRef: null })
const targets = await store.listTargets(actor.tenant_id, { subjectRefs: subjects })
```

### 5.2 Critical code fixes (apply first; each closes a Critical finding)

**RB-01. Authenticate token minting and bind consent to the subject.** *(Decision [DD-9]: which proof the extension presents.)*

```diff
--- a/services/api/src/bff/router.mjs
+++ b/services/api/src/bff/router.mjs
@@ if (path === '/bff/edge/profile-token' && method === 'POST') {
-    try {
-      const body = await readJsonBody(req)
-      const patientUuid = body.patient_uuid
+    try {
+      const principal = await resolveEdgePrincipal(req, res)   // patient session OR one-time link code + DPoP key (jkt)
+      if (!principal) return true
+      const body = await readJsonBody(req)
+      const patientUuid = principal.patient_uuid                // resolved server-side, never from the body
       const retailerId = body.retailer_id
@@
+      await enforce({ actor: principal.asActor(), req, resource: 'dietary_profile_token', action: 'issue',
+                      patientRef: patientUuid, tenantId: principal.tenant_id, recipient: retailerId })

--- a/services/api/src/consent-register.mjs
+++ b/services/api/src/consent-register.mjs
-  async hasActiveConsent(consentRef, requiredPurpose = 'C2', now = Date.now()) {
+  async hasActiveConsent(consentRef, requiredPurpose = 'C2', now = Date.now(), { subjectRef = null, recipient = null } = {}) {
@@
+    if (subjectRef && record.patient_ref !== subjectRef) return false
+    if (targetCategory === 'C3' && !(record.recipients || []).includes(recipient)) return false
-    const cached = this.cache.get(consentRef)
+    const cached = this.cache.get(`${consentRef}|${subjectRef}|${targetCategory}`)   // cache key must include subject and purpose

--- a/services/api/src/exchange/token-service.mjs
+++ b/services/api/src/exchange/token-service.mjs
-    const c1 = await this.consent.hasActiveConsent(c1ConsentRef, 'C1')
+    const c1 = await this.consent.hasActiveConsent(c1ConsentRef, 'C1', Date.now(), { subjectRef: patientUuid })
```

**RB-02. Take identity from the session, never from the request; authorise consent routes.**

```diff
--- a/services/api/src/bff/router.mjs
+++ b/services/api/src/bff/router.mjs
 if (path === '/bff/consent/state' && method === 'GET') {
-   const patientRef = url.searchParams.get('patient_ref')
+   await enforce({ actor, req, resource: 'consent_registry', action: 'read', patientRef: actor.user_id, tenantId: actor.tenant_id })
+   const patientRef = actor.user_id                          // patients only; clinical staff use a relationship-checked route
@@ same change for /bff/consent/telemetry (shopper_ref from the session's derived Shopper_ID) and /bff/consent/dsr GET and POST
@@ /bff/consent/grant:  action 'create'   — patient (self) or clinic-assisted witness with relationship
@@ /bff/consent/revoke: action 'revoke'   — assert record.patient_ref === actor.user_id (patient) or relationship.can_write (clinician)
```

**RB-03. Make revocation purpose-independent, and repair the consent taxonomy.**

```diff
--- a/services/api/src/bff/router.mjs
+++ b/services/api/src/bff/router.mjs
-    const patientJtis = state.revocationsByPatient.get(revoked.patient_ref) || []
-    for (const jti of patientJtis) state.revokedJtis.add(jti)
+    // I5: only C1 withdrawal ends care-token validity.
+    //   C2 -> reissue token with telemetry_enabled=false, purge queued events, gateway rejects C2 events at once
+    //   C3 -> stop payer enclave inclusion for that payer only;  C4 -> exclude from future aggregate releases
+    let patientJtis = []
+    if (revoked.purpose === 'C1') {
+      patientJtis = await store.listJtisByPatient(revoked.patient_ref)
+      await store.addRevokedJtis(patientJtis, 'C1_revoked')      // exchange.revoked_jtis (persisted, shared across instances)
+    }

--- a/shared/consent.ts   and   services/api/src/consent-register.mjs
-  diary:           'C3'      // nutritional diary and targets
-  payer_analytics: 'C4'
+  payer_sharing:   'C3'      // per named insurer, default off, expires in 12 months, record.recipients = [payer_id]
+  aggregate_improvement: 'C4'
+  // 'diary' is a C1 feature; remove it from the consent taxonomy
```

**RB-04. Make the PDP action-aware.**

```diff
--- a/services/api/src/bff/pdp.mjs
+++ b/services/api/src/bff/pdp.mjs
-const ROLE_ALLOW_MATRIX = { viewing_dietician: new Set(['clinical_profile', 'care_log', ...]), ... }
+import permissions from '../../../../policy/data.json' with { type: 'json' }
+const ROLE_PERMISSIONS = permissions.nutriscore.permissions   // 'resource:action' lists; generated, not hand-edited
@@ evaluate()
-    if (!allowedResources.has(resource)) return deny(...)
+    if (!(ROLE_PERMISSIONS[actor.app_role] || []).includes(`${resource}:${action}`)) return deny('NO_PERMISSION')
@@ production boot
+    if (process.env.NODE_ENV === 'production' && !process.env.OPA_URL) throw new Error('POLICY_ENGINE_REQUIRED')
```

**RB-12. Reject, never default.**

```diff
--- a/services/api/src/bff/oidc.mjs
+++ b/services/api/src/bff/oidc.mjs
-  const appRole = VALID_ROLES.has(rawRole) ? rawRole : 'patient'
+  if (!VALID_ROLES.has(rawRole)) throw new AuthError('UNKNOWN_ROLE')
-    tenantId: String(payload?.tenant_id || '00000000-0000-0000-0000-000000000000'),
+    tenantId: requireTenantIfHospital(payload),          // reject when org_kind=hospital and tenant_id is missing
```

Also delete `POST /v1/auth/session` (`server.mjs:397-423`) and make `claimsFromRequest` / `requireRole` verified-only or remove both (`shared/claims.ts:202-206`, `shared/rbac.ts`).

### 5.3 File-by-file refactoring plan

Priority: **P0** before any real patient data or pilot traffic · **P1** before pilot onboarding · **P2** before Gate 2 · **P3** hardening.

| Pri | File | Change | Closes |
|---|---|---|---|
| P0 | `services/api/src/bff/router.mjs:108-153` | Authenticate token route; derive subject server-side; call `enforce` | RB-01 |
| P0 | `bff/router.mjs:436-541` | Session-derived identity on consent state/telemetry/dsr; `enforce` on grant/revoke | RB-02 |
| P0 | `bff/router.mjs:469-489`; `consent-register.mjs:7-13, 74-118`; `shared/consent.ts:5-20` | Purpose-aware revocation, subject binding, C3 recipient binding, taxonomy fix | RB-03 |
| P0 | `bff/pdp.mjs:5-35, 214` | Action-aware permissions from `policy/data.json`; remove local-matrix fallback in production | RB-04 |
| P0 | `bff/oidc.mjs:128-152`; `server.mjs:397-423`; `AuthContext.tsx:223-230` | No fail-open defaults; delete dev session mint | RB-12 |
| P0 | `server.mjs:886-905`; `cad-routes.mjs:196-203, 321-331`; `pg-store.mjs:167-173, 554-570` | Subject-scoped queries; remove `patient` and `tenant_admin` from target/directory lists | RB-06 |
| P1 | **new** `bff/policy-middleware.mjs`; `routes/cad-routes.mjs:30-69` | Replace inline role arrays with `enforce()`; write allow **and** deny decisions | RB-05, RB-10 |
| P1 | `audit/verifier.mjs:28-45`; `pg-store.mjs:418-480` | Hash `policy_rule`, `policy_decision`, `policy_ver`, `purpose`; remove `'allow'` defaults (throw if absent) | RB-10 |
| P1 | `cad-routes.mjs:420-433`; `server.mjs:867-880` | Audit read: tenant-scoped for `hospital_compliance_admin`, metadata-only for `security_privacy_lead`; gate `/audit/verify` | RB-10 |
| P1 | `cad-routes.mjs:123-193`; `pg-store.mjs:121-165` | Staff provisioning via W7 (request → attest → dual-control execute); remove self-attested `licence_verified` | RB-08, RB-11 |
| P1 | `cad-routes.mjs:292-318, 389-417` | Health modes: `tenant_admin` removed (propose only via compliance admin → clinician approves); erasure requires DPO approval and dual control [DD] | RB-05 |
| P1 | `db/migrations/0010_zero_trust_roles.sql` (provided) + rewrite RLS referencing legacy slugs: `0001:287-332`, `0004:57`, `0005:15-44, 131-336`, `0006:22-23, 86` | Org kind, role registry, SoD, relationships, super_admin bypass removal | RB-07, RB-08 |
| P1 | `pg-store.mjs:590-632`; `bff/router.mjs:543-600`; `analytics/enclave-reports.mjs` | Enclave jobs build from their own stores only; reject `cohort_records`/`category_stats`/`cohort_eligibility_decision` from callers; separate payer and retail principals | RB-07 |
| P1 | `cad-routes.mjs:259-277`; `pg-store.mjs:221` | One error constant `SELF_COSIGN_FORBIDDEN`; log denials | RB-15 |
| P2 | `crypto/hsm-signer.mjs:45-103, 180-231` | Remove dev-key fallback for master keys under production; split `K_ret` and `K_pay` into separate signer instances; `rotateKey` requires a completed `iam.key_ceremonies` row; `shamirCombine` unreachable from app code | RB-09 |
| P2 | **new** `routes/break-glass.mjs`, `iam/break-glass-store.mjs` | Request, approve, expire, alert, review (W5) | RB-09 |
| P2 | `bff/router.mjs:61-74, 334-372` | Move `_bffState` (revocations, DSR, care logs, profiles) to Postgres; add `contact_ts`, `channel`, `minutes`, `staff_id` to care logs with P-16 | RB-13 |
| P2 | **new** catalogue review and sponsorship services | `role:catalogue_reviewer` API; sponsorship slot API with clinical-lead veto | M2, M3 |
| P2 | `infra/keycloak-realm.json:55-97`; `compose.yaml` | New realm roles, `org_kind` mapper, service clients with `serviceAccountsEnabled`; remove committed admin password | M7, M11 |
| P3 | `compose.yaml:64-84, 113-130, 151-155, 175-177`; `0001_baseline.sql:33, 62-72`; `infra/network-policies.yaml` | Separate DBs/roles per zone; use the `svc_*` roles; remove `authenticator` password and PostgREST `.app_role` mapping; add enclave namespaces; deploy and test network policies | RB-14 |
| P3 | `compliance/manifest-permissions.lock.json:5-13` | Restore baseline `["storage","alarms"]`; document or drop `scripting`, `sidePanel`, wildcard hosts; add gateway host | RB-14 (T-07) |
| P3 | `0001:230, 238-248, 349`; `settings.ts:51, 241-256`; `shared.ts:72-80, 116, 228, 254-259`; entitlement JWKS | Delete patient premium remnants (migration step 10) | RB-16 |
| P3 | Tests | Rewrite role assertions in `cad-blueprint-phase4.test.ts`, `wp05-server-trust.test.ts` and any test importing `shared/authz` or `shared/rbac`; delete `shared/authz.ts` and `shared/rbac.ts` once the policy suite replaces them | RB-05 |

**Dependencies that bite:** the JWT `app_role` value changes from `writing_clinician` to `role:writing_clinician`. Every RLS policy and UI gate that compares the old slug (`0001`, `0004`, `0005`, `0006` and `capabilities.mjs`, `masks.mjs`, `navigation.ts`) must change in the same release, or users lose access. Ship a one-release translation shim in `oidc.mjs` that maps old slugs to new ones **only for the five 1:1 mappings** in §2.5, and fails closed for `tenant_admin` and `super_admin`.

### 5.4 Acceptance-test mapping [Architecture §6.2]

| Spec test | What the role model must guarantee | Existing coverage located in the archive | Required new tests |
|---|---|---|---|
| **T-01** token claims | Only `svc:token_exchange` issues; token carries no identity, diagnosis or biomarker; consent bound to subject | `p1-cia-exchange-etl.test.ts` (tagged T-01) | `rb01-unauthenticated-mint-401`; `rb01-consent-for-other-patient-403`; Rego `test_consent_not_bound_blocked` already passes |
| **T-02** token authenticity and revocation | Revocation list is persisted and shared across instances | `p1-cia-exchange-etl.test.ts` (tagged T-02); `wp06-token-verification.test.ts` covers token verification but carries no T-xx tag | Restart the API and assert a revoked JTI is still rejected (RB-13) |
| **T-06** no forbidden capture | Retailer, insurer and CPG roles cannot read T1 or Stage 1; extension reaches only the gateway | `e2e/acceptance-t03-t06-t08-t13.spec.ts` | Matrix-as-test: for every Domain A role, every resource/action not in §4.3 returns deny; `retailer_enclave_consumer` calling `/bff/consent/telemetry` returns 403 |
| **T-07** manifest permissions | Lock equals baseline plus signed deltas | None located; `check:manifest-permissions` is in `package.json` but `scripts/` is not in the archive | CI job fails on `scripting`, `sidePanel`, wildcard hosts or missing gateway host without a Security Lead approval record |
| **T-08** consent revocation SLAs | C2 revoke stops capture ≤ 5 min, C1 revoke kills care tokens, **C3/C4 revoke leaves C1 tokens valid (I5)** | `wp13-gateway-bronze-ingest.test.ts`, `wp12-telemetry-v2.test.ts`, the T-08 e2e | `i5-c3-revoke-keeps-token-valid`; `i5-c4-revoke-keeps-token-valid`; `c2-revoke-immediate-no-30s-cache` (the 30 s `CACHE_TTL_MS` must not delay negative transitions); Rego `test_c3_revocation_cannot_revoke_token` |
| **T-09** re-identification risk | Only `svc:enclave_*` build reports; k ≥ 20 and linkage ≤ 0.09 enforced server-side | `p3-analytics-validation-enclaves.test.ts` | POST with caller-supplied `cohort_records` returns 403; Rego `test_rule_p09_fires`, `test_t5_k19_blocked` |
| **T-10** audit tamper detection | Chain verifies; entries carry the real rule and version; denials and T0 reads present; decision fields inside the hash | `p0-foundation.test.ts`, `wp09-cad-interim.test.ts`, `wp19-harnesses-runbooks.test.ts` | Mutate `policy_decision` in a row and assert verify fails; assert a denied request produces `DENY:` row; assert T0 read fails closed when `appendCadAudit` throws |
| **T-14** Kenyan residency egress | P-15 plus network policy | None located; `check:residency` script absent from archive | `x-ns-region: US` request returns `P15_RESIDENCY`; conftest/kubeconform on `infra/network-policies.yaml` including enclave namespaces |
| **T-15** backup and restore | Restore drill needs a dual-control operator session; audit chain verifies afterwards | None located | Drill script requires an approved JIT session; assert chain verification after restore |

Tests not listed (T-03 latency, T-04 scoring accuracy, T-05, T-11 to T-13) are not access-control tests and are unaffected by this blueprint.

### 5.5 Sign-off ledger: design decisions this blueprint makes that the specifications do not

| ID | Decision | Default in this blueprint | Owner (from the specs) |
|---|---|---|---|
| DD-1 | Hospital staff provisioning path | Compliance admin requests; platform operator executes under dual control | General Counsel + Security & Privacy Lead |
| DD-2 | Clinician licence attestation | `clinical_lead` attests against the statutory register | Clinical Lead |
| DD-3 | Out-of-bounds guideline override | Requires `clinical_lead` approval | Clinical Lead |
| DD-4 | Break-glass limits | Grant ≤ 4 h, post-review ≤ 24 h, second approver mandatory | Security & Privacy Lead |
| DD-5 | Second-clinician co-sign on potassium/phosphorus targets (already in code) | Retained as defence in depth | Clinical Lead |
| DD-6 | Regulator access (ODPC, DHA) | Lawful request through General Counsel and Security & Privacy Lead; no standing login | General Counsel |
| DD-7 | Split of tenant admin into compliance and billing | Two roles, mutually exclusive | Product |
| DD-8 | Release approver for T5 templates; second reviewer for `HIGH_CONFIDENCE` | Security & Privacy Lead; second `catalogue_reviewer` | Security & Privacy Lead |
| DD-9 | How the extension proves who is asking for a token | Patient session, or one-time link code plus DPoP key thumbprint | CTO + Security & Privacy Lead |
| DD-10 | Policy-bundle release approval | CTO and Security & Privacy Lead co-approve | CTO |
| DD-11 | **Specification tension.** [Architecture §5.4] says the token service "refuses to issue without active C1 **and** C2", yet the same section says a patient who revokes C2 "keeps grades on the device if C1 is active". The code follows the second reading (C2 optional, `telemetry_enabled` flag). Reconcile the text before T-08 is signed | C1 required; C2 sets `telemetry_enabled` | Privacy lead |

### 5.6 Residual risk and what was not checked

- **Extension and gateway source were absent**, so extension-side permissions, token storage, DPoP use and the content-security posture are unassessed (§0.2).
- **Runtime behaviour was not exercised.** Findings are from reading code paths. Four are high-confidence logic reads (RB-01, RB-03, RB-04, RB-06); the rest are equally direct but depend on which routes the deployed build exposes.
- **The policy bundle proves the policy, not the wiring.** The 55 tests show the Rego decides correctly given a correct input. Correct input depends on the PEP always sourcing `relationship`, `consent`, `resource_scope` and `network.region` server-side; a single route that copies them from the body reopens RB-02.
- **The SQL was parsed, not run.** Run it on a restored copy first. Step 3 quarantines `tenant_admin` and `super_admin` rows; do not apply it until at least one `platform_operator` pair and one `hospital_compliance_admin` per tenant are provisioned, or you will lock yourself out.
- **Two spec statements could not be satisfied by any role design:** the Hospital DPO custodian seat sits outside NutriScore's employment, so its identity proofing needs a contract and an onboarding process, not just a role row; and "no single person can reach both keys" is a property of how HSM partitions are provisioned, which this archive does not show.
