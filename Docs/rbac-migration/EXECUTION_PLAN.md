# NUT-04 Zero-Trust Role Composition & Access Boundary — Execution Plan

> **Branch:** `rbac/zero-trust-roles` · **Base Baseline SHA:** `9245ef7a` · **Status:** Ready for Human Approval (Phase A complete; zero production/test files altered)  
> **Companion Ledgers (`docs/rbac-migration/`):** [`CONTEXT.md`](CONTEXT.md) · [`findings.md`](findings.md) (`L1`) · [`role-census.md`](role-census.md) (`L2`) · [`route-coverage.md`](route-coverage.md) (`L3`) · [`static-segments.md`](static-segments.md) (`L4`) · [`contracts.md`](contracts.md) (`L5`) · [`data-migrations.md`](data-migrations.md) (`L6`) · [`invariants-and-acceptance.md`](invariants-and-acceptance.md) (`L7`) · [`decisions.md`](decisions.md) (`L8`) · [`shims-and-flags.md`](shims-and-flags.md) (`L9`) · [`risk-and-rollback.md`](risk-and-rollback.md) (`L10`) · [`shadow-diff.md`](shadow-diff.md) (`L11`) · [`tests.md`](tests.md) (`L12`) · [`overlaps-and-docs.md`](overlaps-and-docs.md) (`L13`)

---

## 1. Baseline Summary

- **Repository state at `9245ef7a`:** Pre-existing uncommitted `Docs/` reorganization and `src/extension.rar` on branch `rbac/zero-trust-roles`; preserved untouched per A2. Environment confirmed **local dev/CI only** (zero live pilot data, zero production Keycloak users or consent rows).
- **CI baseline (`.\bin\nut.ps1 ci`):** **GREEN (20/20 steps exit 0)** on unchanged code:
  - **Vitest:** **74 test files passed, 1,244 tests passed** (docs previously cited stale `1,223 / 66`).
  - **Bundle budgets (gzip):** popup `35.70 / 40 KB`, sidepanel `36.47 / 60 KB`, dashboard `63.75 / 70 KB`, cad `88.53 / 110 KB` (21.47 KB CAD headroom), options `32.17 KB`.
  - **Static role census (`L2`):** `patient`=300, `writing_clinician`=155, `super_admin`=103, `tenant_admin`=98, `compliance_auditor`=59, `viewing_dietician`=57, `service`=54, `commercial_stakeholder`=52 across eleven duplicate registries.
- **OPA bundle baseline (`docs/rbac-migration/bundle/nutriscore_rbac_bundle/`):** `policy/authz.rego`, `policy/sod.rego`, `policy/data.json`, and `policy/authz_test.rego` (55 Rego tests targeting OPA `1.4.2`) verified on disk. `opa` binary/container is not yet present in `compose.yaml` or `docker/toolchain.Dockerfile`.

---

## 2. Finding-by-Finding Closure Design (`RB-01`…`RB-20`)

| Finding | Sev | Verified Target Files | Design Change | Invariants Closed | Failing Test First | Legit Flow / Smoke |
|---|---|---|---|---|---|---|
| **RB-01** | Critical | `services/api/src/bff/router.mjs`, `services/api/src/exchange/token-service.mjs`, `services/api/src/consent-register.mjs` | Authenticate `POST /bff/edge/profile-token` & `POST /bff/consent/subject-token`; accept authenticated `role:patient` OIDC session OR single-use `public.patient_links` code + `cnf.jkt` DPoP proof (DD-9); derive `patient_uuid` server-side; fail closed on missing C1 consent; call `enforce()`. | `N2`, `N4`, `N8`, `P-06`, `T-01` | `rb01-unauthenticated-mint-401`, `rb01-consent-for-other-patient-403` | `S4`, `T-01` |
| **RB-02** | Critical | `services/api/src/bff/router.mjs` | Derive `patient_ref` / `shopper_ref` from `actor.user_id` (or server-verified treatment relationship for clinician-assisted witness) on `/bff/consent/{state,grant,revoke,telemetry,dsr}`. Ignore/reject body `patient_ref` spoofing on self routes. | `N8`, `P-01`, `P-06` | `rb02-consent-body-override-denied` | `S6`, `S7` |
| **RB-03** | Critical | `services/api/src/bff/router.mjs`, `services/api/src/consent-register.mjs`, `src/shared/consent.ts` | Enforce **I5**: only `C1` revoke calls `store.addRevokedJtis(..., 'C1_revoked')`; `C2` revoke reissues DPT with `telemetry_enabled=false` + clears queues + immediately busts 30s gateway cache; `C3` revoke stops named-payer sharing only; `C4` revoke excludes future aggregates. Repair taxonomy: `payer_sharing='C3'` (recipient-bound, 12m expiry), `aggregate_improvement='C4'`, remove `'diary'` from C3. Reject legacy `'diary'`/`'payer_analytics'` cleanly (`SHIM-03`). | `N7 (I5)`, `P-06`, `P-14`, `T-08` | `i5-c3-revoke-keeps-token-valid`, `i5-c4-revoke-keeps-token-valid`, `c2-revoke-immediate-no-30s-cache` | `S6`, `S7`, `T-08` |
| **RB-04** | Critical | `services/api/src/bff/pdp.mjs`, `services/api/src/bff/router.mjs` | Replace resource-only `ROLE_ALLOW_MATRIX` with `resource:action` checks generated into `policy/data.json`; require `lic_ok=true` `role:writing_clinician` decision on `clinical_profile:{create,update,sign}`; remove local matrix fallback in production (`NODE_ENV==='production' && !OPA_URL` throws). | `N2 (P2)`, `N8`, `P-03` | `rb04-dietitian-cannot-sign-profile`, `rb04-compile-requires-c1-consent` | `char-writing-clinician-compile-sign`, `S4` |
| **RB-05** | Critical | `services/api/src/bff/policy-middleware.mjs`, `services/api/src/routes/cad-routes.mjs`, `src/shared/{authz,rbac}.ts` | Replace all inline `requireActor({roles})` arrays with `enforce({resource, action, resolveScope, resolveSubject})`; remove `tenant_admin` from `health_modes` write & `patient_directory`; remove `compliance_auditor` platform/tenant conflation; migrate tests & retire dead `src/shared/{authz,rbac}.ts` in Wave 5. | `N8`, `P-01`..`P-19` | `rb05-tenant-admin-cannot-write-health-modes`, `rb05-relationship-required-t0` | `char-clinician-targets-modes`, `S5` |
| **RB-06** | High | `services/api/src/server.mjs`, `services/api/src/bff/masks.mjs`, `services/api/src/routes/cad-routes.mjs`, `services/api/src/pg-store.mjs` | Remove `patient` & `tenant_admin` from `/api/v1/cad/targets` & patient directory; scope patient self-reads strictly to `subject_ref == actor.user_id`; restrict non-clinical human T0 reads to masked views (`billing`, `aggregate`, `pseudonymised`, `metadata`) or break-glass (`P-18`). | `N4`, `P-01`, `P-02`, `P-18` | `rb06-patient-cross-patient-directory-denied`, `rb06-admin-cannot-read-targets` | `char-patient-own-record-consent`, `S5` |
| **RB-07** | High | `services/api/src/analytics/enclave-reports.mjs`, `services/api/src/bff/router.mjs`, `services/api/src/routes/cad-routes.mjs`, `services/api/src/pg-store.mjs`, `db/migrations/0010,0012` | Add `tenants.org_kind`; enforce enclave reports are built exclusively by `svc:enclave_t4`/`svc:enclave_t5` from isolated enclave stores; reject caller-supplied `cohort_records`/`category_stats`/`cohort_eligibility_decision`; enforce `P-08`/`P-09`/`P-13` (`k >= 20`, `orders >= 10`, `linkage <= 0.09`, fixed templates only). | `N3 (I1)`, `N6 (I4)`, `P-07`, `P-08`, `P-09`, `P-13`, `T-09` | `rb07-caller-cohort-records-rejected`, `rb07-retailer-cannot-read-t1` | `S9`, `char-commercial-retail-report` |
| **RB-08** | High | `db/migrations/0010,0012,0013`, `services/api/src/routes/cad-routes.mjs`, `services/api/src/server.mjs` | Abolish `super_admin` & split `tenant_admin` into mutually exclusive `role:hospital_compliance_admin` & `role:hospital_billing_admin` (DD-7); remove `super_admin` bypass from `app_private.apply_tenant_wall` & re-apply across all 16 wall tables; replace ad-hoc member writes with W7 four-eyes onboarding (`iam.role_assignments` + `enforce_sod()`). | `N8`, `P-01`, `P-10`, `P-18` | `rb08-super-admin-rejected-no-rls-bypass` | `w7-dual-control-operator-onboarding`, `S5` |
| **RB-09** | High | `services/api/src/crypto/hsm-signer.mjs`, new `services/api/src/routes/break-glass.mjs` + `iam/break-glass-store.mjs`, `compose.yaml` | Remove `ALLOW_STAGE_A_CRYPTO` dev master-key fallback in production; split `K_ret` & `K_pay` signer partitions (`HsmSigner` instances); require completed 2-of-3 `iam.key_ceremonies` row on `rotateKey`; make `shamirCombine` unreachable from app code; implement W5 break-glass (`<=4h`, `<=24h` post-review, mandatory 2nd approver, DPO alert). | `N8`, `P-11`, `P-18`, `T-15` | `rb09-prod-rejects-dev-master-key`, `rb09-rotate-requires-2of3-quorum`, `rb09-break-glass-requires-dual-approval` | `w3-key-ceremony-2of3-quorum`, `w5-break-glass-read-only` |
| **RB-10** | High | `services/api/src/audit/verifier.mjs`, `services/api/src/pg-store.mjs`, `services/api/src/bff/policy-middleware.mjs`, `services/api/src/routes/cad-routes.mjs`, `services/api/src/server.mjs`, `scripts/verify-audit-chain.mjs` | Version row hash (`hash_version`: `1` legacy preserved read-only, `2` mandatory for new writes including `policy_ver`, `policy_rule`, `policy_decision`, `purpose`); throw if `policy_*` omitted; log BOTH allow & deny PEP decisions; fail closed T0 reads if audit write throws (`P-17`); split tenant audit read (`hospital_compliance_admin`) vs cross-tenant metadata (`security_privacy_lead`). | `N10`, `P-17`, `T-10` | `rb10-tamper-policy-decision-fails-verify`, `rb10-deny-writes-audit-row`, `rb10-t0-read-fails-closed-on-audit-err` | `S8`, `char-compliance-auditor-read` |
| **RB-11** | Medium | `services/api/src/routes/cad-routes.mjs`, `services/api/src/pg-store.mjs` | Enforce W7 staff provisioning workflow: compliance admin cannot self-attest `licence_verified=true`; require `role:clinical_lead` `KMPDC` licence attestation (DD-2) before `role:writing_clinician` `lic_ok=true` activates. | `N2 (P2)`, `P-03`, `P-10` | `rb11-admin-cannot-self-attest-licence` | `w7-clinical-lead-licence-attestation` |
| **RB-12** | Medium | `services/api/src/bff/oidc.mjs`, `services/api/src/server.mjs`, `src/ui/src/cad/context/AuthContext.tsx`, `src/shared/claims.ts` | Reject unknown roles (`UNKNOWN_ROLE`) instead of defaulting to `patient` or `tenant_admin`; reject hospital tokens missing `tenant_id`; delete `POST /v1/auth/session` dev mint (`server.mjs:397-423`); make `AuthContext` fail closed ("Unauthorised"). | `N8`, `P-01`, `P-04` | `rb12-unknown-role-rejected`, `rb12-dev-session-mint-removed` | `S5` |
| **RB-13** | Medium | `services/api/src/bff/router.mjs`, `services/api/src/pg-store.mjs`, `db/migrations/0010,0011` | Move `_bffState` (`revocations`, `dsr`, `care_logs`, `profiles`, `consents`) to Postgres; persist JTI revocations in `exchange.revoked_jtis`; enforce `P-16` fields (`staff_id`, `realtime_ts`, `channel`, `minutes > 0`, `source != patient_app_telemetry`) on `care_logs`. | `P-16`, `T-02` | `rb13-revocation-survives-api-restart`, `rb13-care-timelog-rejects-missing-fields` | `T-02`, `w4-care-timelog-billing-integrity` |
| **RB-14** | Medium | `compliance/manifest-permissions.lock.json`, `src/extension/manifest.json`, `compose.yaml`, `infra/network-policies.yaml`, `db/migrations/0013` | Drop unused `scripting` from `manifest.json` & lock; keep `sidePanel` (ADR-004) + 5 grocery hosts with Security & Privacy Lead approval metadata in lock; add gateway host (`https://api.nutriscore.co.ke/*`). Separate DB zone roles (`NOLOGIN NOBYPASSRLS`), enclave network policies (`enclave-t4`, `enclave-t5`), remove committed Keycloak admin secret default. | `N9`, `T-07`, `T-14` | `rb14-manifest-lock-matches-approved-baseline`, `rb14-network-policies-valid-with-enclaves` | `S1`, `T-07`, `T-14` |
| **RB-15** | Medium | `services/api/src/pg-store.mjs`, `services/api/src/store.mjs`, `services/api/src/routes/cad-routes.mjs` | Standardize on `SELF_COSIGN_FORBIDDEN` (`403` + audit deny row) across all stores/routes; retain second-clinician co-sign for potassium/phosphorus targets (DD-5). | `N2 (P2)`, `P-10` | `rb15-pg-self-cosign-returns-403-and-audits` | `dd5-second-clinician-cosign-potassium` |
| **RB-16** | Medium | `db/migrations/0013`, `src/extension/{entitlement.js,config.js}`, `src/ui/src/app/lib/db/{settings,shared}.ts`, `config/public-keys/entitlement.jwks.json` | Retire paid patient tier: drop `public.payments`, `public.catalog_premium`, `users.is_premium`; remove `nutri_entitlement` IDB stores/premium UI checks & `entitlement.jwks.json`. Keep offline free scoring intact (`S2`). | `N5 (I3)` | `rb16-zero-premium-tables-and-stores` | `S2` |
| **RB-17** | Critical *(New)* | `src/extension/background.js` (`:728-735`) | Fix `C2_REVOKED` handler so it clears queued telemetry & calls BFF reissue (`telemetry_enabled=false`), **never** calling `NutriSecureTokenStore.wipeTokenAndKeys()` (which previously destroyed C1 care DPT & `active_dpt_bounds`). Keep `wipeTokenAndKeys()` exclusively for `C1_REVOKED` / explicit device signout. | `N7 (I5)`, `N1`, `T-08` | `rb17-ext-c2-revoke-preserves-c1-dpt` | `S2`, `S6`, `T-08` |
| **RB-18** | High *(New)* | `services/api/src/server.mjs` (`:149, 206-282, 831, 942-964, 988-1099`) | Authenticate `/v1/consent/{register,revoke,:ref}` via BFF/OIDC or verified gateway identity + `enforce()`; wire `enforce()` onto `/v1/canary/{evaluate,rollback,cohort}` unconditionally (remove `NODE_ENV==='production'` skip), `/v1/capabilities`, `/v1/events`, `/v1/sync`, `/v1/sync/snapshot`, and `/v1/metrics` (`platform_operator` / Prometheus scrape token). | `N8`, `P-01`, `P-17` | `rb18-v1-consent-and-canary-require-auth` | `S7`, route-coverage guard = 0 gaps |
| **RB-19** | Medium *(New)* | `scripts/check-rls-policies.mjs`, `scripts/verify-audit-chain.mjs`, `package.json` | Repair `check-rls-policies.mjs` to assert `FORCE ROW LEVEL SECURITY` on real `0001`–`0013` tables + wire into `npm run ci`; parameterize `verify-audit-chain.mjs` (`COMPOSE_PROJECT`, `PGUSER=nutriscore_app`, `PGDATABASE=nutriscore`) and support mixed `hash_version` v1+v2 verification. | `N10`, `T-10` | `rb19-rls-guard-covers-all-tables` | `S8`, `.\bin\nut.ps1 ci` |
| **RB-20** | Medium *(New)* | `src/extension/entitlement.js`, `src/extension/background.js`, `src/ui/src/services/storage.ts` | Remove dead `/functions/v1/entitlement` Supabase function call (`entitlement.js`); migrate direct PostgREST queries in `background.js` & `storage.ts` onto BFF endpoints or updated RLS-safe `role:*` contracts with zero Supabase leakage. | `ADR-001`, `N8` | `rb20-extension-uses-bff-not-functions-v1` | `S1`, `S4`, `S5` |

---

## 3. Decision Sign-Off Reconciliation (Confirmed by User 2026-12-10)

All 11 blueprint Design Decisions (`DD-1`…`DD-11`) plus 3 operational/environment decisions were explicitly confirmed in [`decisions.md`](decisions.md):
- **DD-1 / DD-7:** Split `tenant_admin` into mutually exclusive `role:hospital_compliance_admin` and `role:hospital_billing_admin`; staff provisioning uses W7 (`hospital_compliance_admin` requests -> `clinical_lead` attests clinician licence -> dual-control `platform_operator` executes + SoD check). No `hospital_access_admin` role.
- **DD-2 / DD-3 / DD-5:** `role:clinical_lead` attests clinician `KMPDC` licences and approves out-of-bounds guideline overrides; retain second-clinician co-sign (`SELF_COSIGN_FORBIDDEN`) for potassium/phosphorus targets.
- **DD-4:** Break-glass is time-boxed read-only `<= 4h` (`14400s`), post-access review `<= 24h`, mandatory 2nd approver (`!= requester`), alerting DPO & hospital compliance admin.
- **DD-6:** Regulator access (`ODPC`/`DHA`) handled through lawful request by `role:general_counsel` + `role:security_privacy_lead`; zero standing regulator login.
- **DD-8:** `role:security_privacy_lead` approves T5/T4 enclave release templates; second `role:catalogue_reviewer` required for `HIGH_CONFIDENCE`.
- **DD-9:** `POST /bff/edge/profile-token` supports **both** authenticated `role:patient` OIDC session OR single-use link code (`public.patient_links`) + `cnf.jkt` DPoP proof; `patient_uuid` always resolved server-side.
- **DD-10:** `role:cto` + `role:security_privacy_lead` co-approve OPA policy-bundle releases.
- **DD-11:** Token issuance requires **C1 only** (`C2` optional, toggles `policy.telemetry_enabled`); reconcile contradictory `Architecture §5.4` line ("C1 **and** C2") with line 773 ("C2 revoked keeps grades if C1 active").
- **D-Env / D-Cust / D-Lock:** Local dev/CI only; seed synthetic `@example.test` accounts per canonical role in dev Keycloak & `db/seeds/` (with production cutover gated on named humans & external Hospital DPO onboarding); keep `sidePanel` + 5 grocery hosts in `manifest-permissions.lock.json` with Security Lead approval record, drop `scripting`, add gateway host.

---

## 4. Phased Implementation Wave Plan

### Wave 0 — Orientation Guardrails & Non-Destructive Test Harness (`A7` — Tests-Only Commit)
- **T-0.1 (Tooling):** Pin `openpolicyagent/opa:1.4.2` in `docker/toolchain.Dockerfile` (verified SHA/version `1.4.2`) + optional `opa` sidecar in `compose.yaml` (`openpolicyagent/opa:1.4.2`). Sync bundle tests from `docs/rbac-migration/bundle/` or verify `opa test` works in Docker (`./bin/nut opa test`). *(Config/Docker prep commit.)*
- **T-0.2 (Tests-only commit on unchanged code):** Write `S1`–`S10` missing smoke tests (`smoke-zero-trust.test.ts`), the 6 golden-master legacy characterization tests (`char-*.test.ts`), and `T-10` audit mutation check in [`tests.md`](tests.md). Verify 100% pass on unchanged runtime code.
- **T-0.3 (Report-only route scanner):** Add `scripts/check-route-coverage.mjs` in report-only mode (emits table of unguarded endpoints matching [`route-coverage.md`](route-coverage.md)).
- **T-0.4 (SSOT Schema ADR):** Author [`docs/adr/015-zero-trust-rbac-registry.md`](../adr/015-zero-trust-rbac-registry.md).
- **Exit gate:** `.\bin\nut.ps1 ci` green; `opa test` runs 55/55 in Docker; zero production code modified.

### Wave 1 — P0 Critical Security Fixes (Stop the Bleeding, Preserving Legacy Compatibility)
- **T-1.1 (`RB-01`, `DD-9`):** Failing tests -> authenticate `/bff/edge/profile-token` & `/bff/consent/subject-token` (OIDC patient session OR unexpired `patient_links` code + `cnf.jkt` DPoP proof); server-derived `patient_uuid` -> legit `S4` green.
- **T-1.2 (`RB-02`):** Failing test -> ignore/reject body `patient_ref` / `shopper_ref` on `/bff/consent/*`; bind strictly to session `user_id` or clinician active treatment relationship -> `S6` green.
- **T-1.3 (`RB-03`, `RB-17`, `DD-11`):** Failing tests -> fix C1–C4 taxonomy (`payer_sharing='C3'`, `aggregate_improvement='C4'`), remove `'diary'` C3 mapping, stop revoking C1 JTIs on C2/C3/C4 revoke (`router.mjs`), fix `src/extension/background.js:728-735` so `C2_REVOKED` preserves C1 DPT & reissues `telemetry_enabled=false`, add immediate C2 revoke cache-invalidation on telemetry gateway (`S7`), update Architecture §5.4 wording -> `S6`, `S7`, `S2` green.
- **T-1.4 (`RB-04`):** Failing tests -> make `pdp.mjs` action-aware (`resource:action` from generated permissions), enforce `lic_ok=true` `writing_clinician` decision on `sign`, remove prod matrix fallback -> `char-writing-clinician-compile-sign`, `S4` green.
- **T-1.5 (`RB-06`, `RB-12`, `RB-18`):** Failing tests -> remove `patient`/`tenant_admin` from target & directory routes, remove default-to-`patient`/`tenant_admin` fallbacks (`oidc.mjs`, `AuthContext.tsx`), delete `POST /v1/auth/session`, require auth on `/v1/consent/*`, remove `NODE_ENV==='production'` bypass on `/v1/canary/*` & auth `/v1/metrics` -> `S5`, `S1` green.
- **Rollback trigger:** Any regression in `S1`–`S7` or characterization suite -> revert single finding commit or toggle feature guard.

### Wave 2 — PEP Middleware, OPA Shadow -> Enforce Cutover & Policy-Bound Audit (`RB-05`, `RB-10`, `RB-15`)
- **T-2.1 (Audit `v1`/`v2` & Denials, `RB-10`, `RB-15`):** Failing tests (mutation check on `policy_decision`, failed audit on T0 read fails closed, `SELF_COSIGN_FORBIDDEN`) -> add `hash_version` column (`dbmate` partial step or verifier v1/v2 support), throw if `policy_*` absent, unify `SELF_COSIGN_FORBIDDEN`, repair `verify-audit-chain.mjs` defaults (`RB-19` partial) -> `S8` green on mixed v1+v2 rows.
- **T-2.2 (Policy Bundle Promotion + PEP Shadow Mode, `RB-05`, `RB-18`):** Adapt bundle `policy/authz.rego`, `policy/sod.rego`, and `services/api/src/bff/policy-middleware.mjs` into repo (`policy/`), expand Rego tests for `DD-1..11`, wire `opa:1.4.2` in `compose.yaml`, wrap every `/api/*`, `/bff/*`, `/v1/*` route with `enforce()` in **shadow** mode (per-route-group `SHIM-02` flags), log all diffs to [`shadow-diff.md`](shadow-diff.md).
- **T-2.3 (Route-Group Enforce Cutover):** Promote each route group (`AUTH` -> `CONSENT` -> `CLINICAL` -> `EXCHANGE` -> `ADMIN` -> `ENCLAVE` -> `V1_LEGACY`) once `L11` criteria pass (zero false denies across >=50 decisions + mapping every deny diff to a blueprint finding). Turn `scripts/check-route-coverage.mjs` into a blocking CI gate. Author `docs/adr/016-opa-pep-and-edge-auth.md`.
- **Rollback trigger:** False deny in `L11` or p95 PEP latency > 25 ms -> flip offending group flag back to `shadow`.

### Wave 3 — SSOT Registry, Keycloak Realm, `0010`/`0012` DB Cutover, UI & W7 Provisioning (`RB-08`, `RB-11`, `RB-05`)
- **T-3.1 (Single Source of Truth Registry & Codegen):** Create `config/rbac/registry.json` (18 human roles, `svc:*` identities, resources x actions, zones, tiers, consent gates, org kinds, 18 SoD conflict pairs) and `scripts/generate-rbac-artifacts.mjs` generating: `policy/data.json`, `src/shared/rbac-generated.ts`, `src/shared/claims.schema.json`, `services/api/src/bff/capabilities.generated.mjs`, `src/ui/src/cad/navigation.generated.ts`, Keycloak realm role/client JSON fragment, `db/seeds/00_iam_roles.sql`, and docs table. Add `scripts/check-rbac-drift.mjs` to `npm run ci`.
- **T-3.2 (`dbmate` `0010` + `0012` + `oidc.mjs` Dual-Accept + Keycloak Dev Realm):** Run `0010_zero_trust_iam_foundation.sql`; update `infra/keycloak-realm.json` (18 human roles, `svc:*` confidential clients, `org_kind` & `org_id` mappers, drop `auditor_scope`, remove hardcoded admin pass); enable `SHIM-01` for 5 1:1 roles in `oidc.mjs` while failing closed on `tenant_admin`/`super_admin`; deploy `0012_canonical_roles_and_rls_cutover.sql` mapping `role:*`, suspending `tenant_admin`/`super_admin`, replacing `apply_tenant_wall` (no `super_admin` bypass) and re-applying across **all 16 wall tables**, and updating all RLS policies (`0001`–`0008`).
- **T-3.3 (CAD UI, Masks, Nav & W7 Onboarding):** Update `masks.mjs`, `capabilities.mjs`, `navigation.ts`, `Navigation.tsx`, `UserManagementView.tsx`, `AuthContext.tsx` (verify CAD bundle remains `<= 110 KB` gz); add W7 workflow UI/API (`hospital_compliance_admin` requests -> `clinical_lead` `KMPDC` licence attestation -> `platform_operator` four-eyes execute + `enforce_sod()`); seed synthetic `@example.test` dev users (`D-Cust`) -> `S5` green across all 18 human roles + W7 E2E green.
- **Rollback trigger:** Any canonical role locked out under RLS or CAD nav -> enable `SHIM-01` + `dbmate down` on `0012` + restore Keycloak dev export.

### Wave 4 — Enclaves, Catalogue/Sponsorship Firewall, Key Ceremonies, Break-Glass & Care Logs (`RB-07`, `RB-09`, `RB-13`, `RB-14`)
- **T-4.1 (Server-Only Enclaves, `RB-07`):** Remove caller `cohort_records`/`category_stats`/`cohort_eligibility_decision` acceptance in `enclave-reports.mjs`, `router.mjs`, `cad-routes.mjs`, `pg-store.mjs`; enforce `svc:enclave_t4` / `svc:enclave_t5` DB isolation (`P-08`, `P-09`, `P-13`) -> `S9` green, `T-09` green.
- **T-4.2 (Care Logs & Sponsorship / Catalogue Gates, `RB-13`, `DD-3`, `DD-8`):** Deploy `0011_care_timelog_sponsorship_and_catalogue_gates.sql`; migrate remaining `_bffState` maps (`profiles`, `care_logs`, `dsr`, `safety_events`, `consents`) to Postgres; enforce `P-16` billing integrity (`staff_id`, `realtime_ts`, `channel`, `minutes > 0`); add `role:catalogue_reviewer` dual-review `HIGH_CONFIDENCE` API & `role:cpg_brand_sponsor` slot API with `role:clinical_lead` veto & guideline override approval (`DD-3`, `S10`).
- **T-4.3 (HSM Partition Split, W3 Quorum Ceremony & W5 Break-Glass, `RB-09`):** Split `K_ret` & `K_pay` signer instances in `hsm-signer.mjs`; require 2-of-3 distinct custodian seat approvals (`iam.key_ceremonies`) for `rotateKey`; reject `ALLOW_STAGE_A_CRYPTO` in prod; block `shamirCombine` from app code; build `routes/break-glass.mjs` (`<= 4h`, 2nd approver, DPO alert, `<= 24h` mandatory review). Author `docs/adr/017-break-glass-and-quorum-custody.md`.
- **Exit gate:** `S1`–`S10` + W3/W4/W5/W7 tests green; `.\bin\nut.ps1 ci` 0 errors.

### Wave 5 — Contraction, Hardening, Paid-Tier Removal & Documentation (`RB-14`, `RB-16`, `RB-19`, `RB-20`)
- **T-5.1 (Remove Transitional Shims):** Delete `SHIM-01` (`LEGACY_ROLE_TRANSLATION_SHIM`), `SHIM-02` shadow branch, and `SHIM-03` (`CONSENT_PURPOSE_LEGACY_GUARD`); assert strict `role:*` / `svc:*` claims only.
- **T-5.2 (DB Contraction & Zone Isolation, `0013`):** Run `0013_contract_harden_zones_and_retire_premium.sql` (drop `tenant_members_role_transitional`, purge quarantined dev legacy rows, drop `payments`/`catalog_premium`/`is_premium`, provision least-privilege zone DB roles `NOLOGIN NOBYPASSRLS`, drop wildcards); test `db-reset` & `dbmate down`. Repair & wire `scripts/check-rls-policies.mjs` into `npm run ci` (`RB-19`).
- **T-5.3 (Retire Legacy Auth Modules & Paid/Supabase Extension Remnants, `RB-16`, `RB-20`):** Migrate remaining assertions from `cad-blueprint-phase4.test.ts` & `wp05-server-trust.test.ts` (log every privilege change in `L12`), delete `src/shared/authz.ts` & `src/shared/rbac.ts`, delete `src/extension/entitlement.js` legacy `/functions/v1/entitlement` path & `config/public-keys/entitlement.jwks.json`, migrate IDB to v20 dropping `nutri_entitlement` store, finish migrating `background.js` / `storage.ts` PostgREST assumptions to BFF.
- **T-5.4 (Manifest Lock, Network Policies & Docs, `RB-14`):** Update `src/extension/manifest.json` (drop `scripting`, keep `sidePanel` + gateway host `https://api.nutriscore.co.ke/*`) & `compliance/manifest-permissions.lock.json` (with Security & Privacy Lead approval record); add `enclave-t4`/`enclave-t5` network policies to `infra/network-policies.yaml` & verify residency (`T-14`). Author `docs/adr/018-manifest-lock-and-zone-isolation.md`, update `AGENTS.md`, `CLAUDE.md`, `docs/architecture/*`, `docs/operations/{environment-runbook,rbac-operator-runbook,rollback-runbook}.md`.
- **Final Exit Gate:** `.\bin\nut.ps1 ci` (all 22+ gates including OPA, drift, route coverage, RLS) + Playwright E2E + CAD budget `<= 110 KB` gz + `verify-audit-chain` all exit 0.

---

## 5. Dependency DAG & Critical Path

```mermaid
flowchart LR
  T01["W0: OPA 1.4.2 + A7 Tests"] --> T11["W1: RB-01..04,06,12,17,18 P0 Fixes"]
  T01 --> T21["W2: Audit v2 + Self-Cosign"]
  T11 --> T22["W2: PEP Shadow + Route Scanner"]
  T21 --> T22
  T22 --> T23["W2: Enforce Cutover per Group"]
  T23 --> T31["W3: SSOT Registry & Generators"]
  T31 --> T32["W3: 0010+0012 DB, Keycloak, SHIM-01"]
  T32 --> T33["W3: CAD UI, Masks, Nav & W7"]
  T33 --> T41["W4: Enclaves, Care Logs, HSM/W5"]
  T41 --> T51["W5: Contract Shims, 0013, Lock, Docs"]
```

**Critical Path:** `T-0.1/0.2` (OPA + S1-S10/Characterization) -> `W1` (P0 Endpoint/I5/Extension fixes) -> `T-2.1/2.2/2.3` (PEP Shadow->Enforce & Audit v2) -> `T-3.1/3.2/3.3` (SSOT + `0012` RLS Cutover + CAD/W7) -> `T-4.x` (Enclaves/HSM/Break-glass) -> `T-5.x` (Contraction + CI gates + Docs).

---

## 6. One Source of Truth (SSOT) Architecture

- **Authoritative file:** `config/rbac/registry.json` (validated against schema at generation time). Defines:
  - 18 human `role:*` roles + `svc:*` service identities (`domain`, `org_kind`, `clearance`, `mfa_required`, `zone`)
  - Resource-action permissions matrix (`role -> resource:action[]`)
  - 18 SoD conflict pairs (`conflicts[][]`)
  - Capability catalog metadata + UI nav route metadata (no business secrets, compact codes to protect CAD gzip budget)
  - Consent purposes `C1`–`C4` & enclave definitions
- **Generated outputs (header `// @generated by scripts/generate-rbac-artifacts.mjs — DO NOT EDIT`):**
  1. `policy/data.json` (consumed by `authz.rego` & `pdp.mjs`)
  2. `src/shared/rbac-generated.ts` (union `CanonicalRole`, `HumanRole`, `ServiceRole`, `SOD_CONFLICTS`)
  3. `src/shared/claims.schema.json` (updated JSON schema enum & `ver: 2`)
  4. `services/api/src/bff/capabilities.generated.mjs`
  5. `src/ui/src/cad/navigation.generated.ts`
  6. `db/seeds/00_iam_roles.sql` + `infra/keycloak-realm-roles.fragment.json` (synced into `infra/keycloak-realm.json`)
  7. `docs/architecture/role-matrix.generated.md`
- **CI Guard:** `scripts/check-rbac-drift.mjs` runs generator in-memory (`--check`) and fails CI with non-zero exit if any generated artifact differs.

---

## 7. PEP & OPA Architecture

- **Engine:** Pin `openpolicyagent/opa:1.4.2` in `compose.yaml` (`opa` service listening on internal network `:8181`, policies mounted/baked `./policy`) and inside `docker/toolchain.Dockerfile` for deterministic CI `opa check` + `opa test`.
- **Middleware (`services/api/src/bff/policy-middleware.mjs`):**
  - Resolves `actor` exclusively from verified OIDC/BFF session (`oidc.mjs` / `session.mjs`) or mTLS/service token (`svc:*`).
  - Resolves `relationship`, `consent.records`, `resource_scope`, `approvals`, `release`, and `network.region` strictly from server-side DB lookups / verified gateway headers (`never` from request JSON body).
  - Calls OPA REST `/v1/data/nutriscore/authz` (`evaluateRemote`) or local `pdp.mjs` only when `NODE_ENV !== 'production'` shadow/unit test harness explicitly injects a local engine; **fails closed (`503`) if `OPA_URL` unreachable in production**.
  - Synchronously executes `obligations`: `AUDIT_DECISION` (both ALLOW & DENY rows with real `policy_ver`, `policy_rule`, `policy_decision`, `purpose`), `AUDIT_T0_READ_FAIL_CLOSED` (aborts T0 read response with `500` if audit insert throws), and `ALERT_DPO_AND_COMPLIANCE_ADMIN`.

---

## 8. Token & Consent Architecture

- **DPT Issuance (`POST /bff/edge/profile-token`, DD-9):**
  - Mode A: Logged-in `role:patient` OIDC session (`subject_is_actor = true`).
  - Mode B: Unauthenticated extension holding a valid, unexpired, single-use `public.patient_links` code **plus** an asymmetric DPoP proof whose JWK thumbprint (`cnf.jkt`) binds the issued DPT; `patient_uuid` resolved strictly server-side from `patient_links`, then code marked consumed inside transaction.
  - Zero condition strings (`CONDITION_NAMED_PATTERNS` rejected); conservative downward ceiling banding preserved (ADR-010).
- **Consent Purposes & I5 Semantics (`DD-11`, `RB-03`, `RB-17`):**
  - Canonical map: `C1`=`clinician_link`, `C2`=`purchase_timeline`, `C3`=`payer_sharing` (per named `recipients[]`, default off, max 12-month expiry), `C4`=`aggregate_improvement`.
  - **C1 revoke:** Revokes DPT `jti`s in `exchange.revoked_jtis` + extension wipes C1 cipher key & `active_dpt_bounds`.
  - **C2 revoke:** Reissues DPT with `policy.telemetry_enabled=false`, leaves C1 care DPT active, purges queued extension events, immediately evicts gateway positive cache (`c2-revoke-immediate-no-30s-cache`).
  - **C3/C4 revoke:** Removes recipient/cohort flag for future enclave runs only; leaves C1 & C2 intact.

---

## 9. Data Migration Design (`dbmate`)

- Summarized in [`data-migrations.md`](data-migrations.md): split bundle draft `0010_zero_trust_roles.sql` into `dbmate`-compliant reversible files **`0010`** (additive IAM/SoD/break-glass/ceremonies/revoked_jtis/`hash_version`), **`0011`** (domain tables for catalogue/sponsorship/`care_logs` P-16/`session_store`), **`0012`** (coordinated role slug cutover + suspension of legacy `tenant_admin`/`super_admin` + `apply_tenant_wall` rewrite removing `super_admin` and **explicitly re-applying to all 16 existing wall tables** + RLS policy rewrites), and **`0013`** (contraction: drop transitional check & quarantined rows, guarded drop of `payments`/`catalog_premium`/`is_premium`, per-zone `NOLOGIN NOBYPASSRLS` roles).
- All historical `audit.ledger` rows keep `hash_version = 1`; all Wave 2+ rows write `hash_version = 2` (includes `policy_ver`, `policy_rule`, `policy_decision`, `purpose`).

---

## 10. Keycloak & Identity Design

- `infra/keycloak-realm.json` updated (Wave 3):
  - All 18 human `role:*` roles + confidential `svc:*` service clients (`serviceAccountsEnabled: true` for `svc:token_exchange`, `svc:profile_signer`, `svc:enclave_t4`, `svc:enclave_t5`, `svc:scoring`, `svc:consent_pdp`, `svc:telemetry_gateway`, `svc:catalogue_publisher`, `svc:audit_anchorer`).
  - Protocol mappers for `app_role`, `roles[]`, `org_kind`, `org_id`, `tenant_id` (only for `hospital`), `lic_ok`, `acr`, `amr`, `ver = "2"`; remove `auditor_scope`.
  - Dev-only synthetic test users (`@example.test`, e.g., `op-alpha@example.test`, `op-bravo@example.test`, `clin-lead@example.test`, `hca-clinic-a@example.test`, `cust-dpo@example.test`, `cust-sec@example.test`, `cust-ind@example.test`, plus 1 per canonical role); remove committed `KC_BOOTSTRAP_ADMIN_PASSWORD` fallback in `compose.yaml`.
  - Production cutover checklist explicitly requires real named staff & external Hospital DPO onboarding (no auto-mapping of `tenant_admin`/`super_admin`).

---

## 11. Static-Segment Adaptation Matrix

Executed per [`static-segments.md`](static-segments.md): all 15 static-segment groups are either **generated from SSOT** (`claims`, `capabilities`, `navigation`, `policy/data.json`, SQL role seed, Keycloak realm roles), **adapted in place** (`masks`, `UserManagementView`, `AuthContext` fail-closed, `consent.ts`, `cad-routes.mjs`, CI guards), or **retired safely in Wave 5 after replacement parity is proven** (`src/shared/authz.ts`, `src/shared/rbac.ts`, paid-tier stores/tables, `SHIM-01..03`).

---

## 12. Objective Verification & Smoke-Suite Plan

- **Continuous Gate:** Run `.\bin\nut.ps1 ci` + `opa test ./policy -v` + E2E smoke suite after **every** coherent commit group.
- **Characterization & Regression Discipline:**
  - Golden-master suite (`char-*.test.ts`) + `S1`–`S10` (`smoke-zero-trust.test.ts`) written cleanly in Wave 0 on unchanged code (`tests-only` commit).
  - Every `RB-01`…`RB-20` task starts by writing a **failing security test** (`tests/security/...` or `__tests__/rbac/...`), committing or verifying the red test, implementing the fix, and proving both the security test and `S1`–`S10` pass.
  - Exhaustive **Domain A & B Matrix-as-Test**: generated from `config/rbac/registry.json`, asserting every `(role, resource, action)` outside its allowlist receives `ALLOW=false` from OPA + HTTP `403` from PEP, and `check-route-coverage.mjs` asserts 0 unprotected Express/Fastify routes.
  - Only modify legacy tests when a finding explicitly revokes an old privilege (logged in `L12`).

---

## 13. Performance, Bundle Budget & Kenyan Residency Plan

- **Offline Grading (N1):** Extension badge scoring path touches **zero** server endpoints (`S2` proves offline execution); extension permission cleanup drops unused `scripting`, retains `sidePanel` + 5 grocery hosts, adds gateway host (`D-Lock`).
- **PDP Overhead Budget:** OPA sidecar runs on local Docker bridge/pod network (`http://opa:8181`); fast-fail HTTP timeout `<= 500ms` (fail-closed `503` if exceeded); target `< 10ms` p95 per decision so overall CAD API latency stays within spec targets.
- **Bundle Budgets:** Currently CAD eager chunk is `88.53 KB` gzip (`<= 110 KB` limit). Generated `navigation.generated.ts` & capability constants will avoid embedding full Rego/audit matrices in frontend bundles (expected delta `< +3 KB`, total `~91 KB <= 110 KB`).
- **Kenyan Residency (N9, `P-15`, `T-14`):** Gateway/BFF injects verified region header; Zones 1–4 deny `network.region != "KE"` unless `remote_support && transfer_assessment_ref`; `infra/network-policies.yaml` updated with strict egress blocks for `enclave-t4` and `enclave-t5` namespaces.

---

## 14. Risks, Rollback & Shims

- **Managed Shims (`L9`):** Only 4 temporary shims (`SHIM-01` role translation for 5 1:1 roles, `SHIM-02` OPA shadow flags, `SHIM-03` clean rejection guard for old consent names, `SHIM-05` SQL transitional check) + 1 transitional test bridge (`SHIM-06`) — every single one scheduled for removal in **Wave 5**. `SHIM-04` (`audit.ledger` `hash_version` v1/v2) and `SHIM-07` (`DD-9` dual DPT proof) are permanent architectural designs.
- **Rollback Readiness (`L10`):** Every Wave stays independently reversible via git commit groups, `SHIM-02` shadow toggle, and tested `dbmate down` scripts (`0010`–`0013`) + `.\bin\nut.ps1 db-reset` drill.

---

## 15. Documentation & ADR Plan

Per [`overlaps-and-docs.md`](overlaps-and-docs.md):
- New ADRs: `015-zero-trust-rbac-registry.md`, `016-opa-pep-and-edge-auth.md`, `017-break-glass-and-quorum-custody.md`, `018-manifest-lock-and-zone-isolation.md`.
- Updates: `AGENTS.md`, `CLAUDE.md`, `docs/architecture/specs/*` (§5.4 C2 reconciliation per DD-11), `docs/architecture/{system-overview,data-flow,NUT04_Architectural_Audit_Blueprint}.md`, `docs/adr/008-multi-tenant-cad-identity.md`, `docs/operations/{environment-runbook,rbac-operator-runbook,rollback-runbook}.md`.

---

## 16. Plan Completeness Self-Check (§9.2)

| Question | Answer | Evidence |
|---|---|---|
| 1. Every finding (`RB-01`…`RB-20`) mapped to file paths, failing test, fix commit, legit test? | **Yes** | Section 2 above & [`findings.md`](findings.md) (`L1`) |
| 2. Every legacy role covered by golden-master characterization test before changing auth/RLS? | **Yes** | Wave 0 `T-0.2` & [`tests.md`](tests.md) (`L12`) |
| 3. Every static segment in `L4` has named plan & Wave (adapted/generated, never silently deleted)? | **Yes** | Section 11 & [`static-segments.md`](static-segments.md) (`L4`) |
| 4. Smoke suite `S1`–`S10` completely covered (with gaps filled in Wave 0)? | **Yes** | Section 12 & [`tests.md`](tests.md) (`L12`) |
| 5. `dbmate` migration sequence (`-- migrate:up`/`-- migrate:down`, no `BEGIN/COMMIT`, all 16 `apply_tenant_wall` tables re-applied, audit hash versioned)? | **Yes** | Section 9 & [`data-migrations.md`](data-migrations.md) (`L6`) |
| 6. Keycloak realm & `app_role` claim changes coordinated with RLS & UI (`SHIM-01` 5 1:1 roles, fail-closed admin)? | **Yes** | Waves 3 & 5, Section 10, [`contracts.md`](contracts.md) (`L5`) |
| 7. Every transitional shim has owner, flag, expiry condition, and Wave 5 removal task? | **Yes** | Section 14 & [`shims-and-flags.md`](shims-and-flags.md) (`L9`) |
| 8. Rule R4 honored (`opa:1.4.2` inside Docker, never on host) & bundle budgets respected? | **Yes** | Wave 0 `T-0.1`, Sections 7 & 13 |
| 9. All open DDs (`DD-1`…`DD-11` + `D-Env`, `D-Cust`, `D-Lock`) resolved by human decision? | **Yes** | Section 3 & [`decisions.md`](decisions.md) (`L8`) |
| 10. Can someone pick up the next task from `CONTEXT.md` and ledgers cold? | **Yes** | [`CONTEXT.md`](CONTEXT.md) + `L1`–`L13` up to date |
