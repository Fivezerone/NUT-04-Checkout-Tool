# L12 `tests.md` — Test Baseline, Characterization Suite, Security Suite & Legacy Test Log

## 1. Verified Wave 0 Baseline (`9245ef7a` via `.\bin\nut.ps1 ci`)

- **Unchanged Repo Vitest Baseline:** **74 test files passed (74), 1,244 tests passed (1,244)** (`src/ui/src/app/__tests__/*.test.ts`).
- **Wave 0 Tests-Only Vitest Total (`A7` complete):** **76 test files passed (76), 1,258 tests passed (1,258)** (+`smoke-zero-trust.test.ts` [8 tests, S2–S10] + `char-legacy-roles.test.ts` [6 tests, 7 legacy roles]).
- **OPA bundle (`docs/rbac-migration/bundle/nutriscore_rbac_bundle/policy/authz_test.rego`):** **55/55 Rego tests PASSED** on pinned `openpolicyagent/opa:1.4.2` inside `toolchain` (`.\bin\nut.ps1 opa test ... -v`).
- **CI script checks (20 total in `package.json` `"ci"`):** All **20/20 PASSED** (exit code 0). Budgets: popup 35.7 KB (≤40), sidepanel 36.47 KB (≤60), dashboard 63.78 KB (≤70), cad 88.53 KB (≤110).
  - Route-coverage scanner baseline (`scripts/check-route-coverage.mjs`): 52 route branches (`PEP-guarded: 12 | Legacy-guarded: 23 | Public-reviewed: 5 | Unguarded: 12`).
  - Note: `scripts/check-rls-policies.mjs` and `scripts/verify-audit-chain.mjs` exist outside `"ci"` (repaired and wired in Wave 2 / Wave 5).

---

## 2. Planned Golden-Master Characterization Tests (Wave 0 `A7` — Written Against Unchanged Code)

| Test ID | Legacy Role / Component | Legitimate Flow Captured | Must Stay Green After Cutover? | Target Canonical Role |
|---|---|---|---|---|
| `char-writing-clinician-compile-sign` | `writing_clinician` | Create/update patient target, co-sign potassium target (distinct clinician), compile & sign clinical profile with `lic_ok=true`, grant C1 clinical link | Yes | `role:writing_clinician` |
| `char-viewing-dietician-care` | `viewing_dietician` | Read patient directory, read clinical advice/targets, read/write dietary tags, log care contact | Yes | `role:clinical_staff_dietitian` |
| `char-patient-own-record-consent` | `patient` | Read own nutrition profile / thresholds, grant/revoke C1–C4 consents, onboard extension DPT | Yes | `role:patient` |
| `char-compliance-auditor-read` | `compliance_auditor` | Read tenant audit ledger, run audit chain verification, read consent register (no clinical notes) | Yes (tenant audit / metadata) | `role:hospital_compliance_admin` / `role:security_privacy_lead` |
| `char-commercial-retail-report` | `commercial_stakeholder` | Read anonymized k>=20 / orders>=10 T5 retail report and catalogue summary | Yes (k>=20, orders>=10 enforced server-side) | `role:retailer_enclave_consumer` |
| `char-tenant-admin-billing-and-staff` | `tenant_admin` | Manage tenant subscription/invoices (`billing_admin`) & staff compliance requests (`compliance_admin`) | Split per DD-7 | `role:hospital_billing_admin` + `role:hospital_compliance_admin` |

---

## 3. Smoke Suite Coverage Map (`S1`–`S10` — Kept Green Every Task)

| Smoke ID | Existing Coverage? | Wave 0 (`A7`) Test File to Add / Tag |
|---|---|---|
| **S1** Extension builds cleanly in Docker (`check-dist`, `check-no-fixtures-in-dist`) | Covered by CI (`npm run build` + post-build checks) | Keep in `.\bin\nut.ps1 ci` (`smoke-s1`) |
| **S2** Offline reference product set yields expected grades | `p3-analytics-validation-enclaves.test.ts` (20-product workbook) | Add direct smoke tag + offline assertion with zero network fetch (`smoke-zero-trust.test.ts`) |
| **S3** Naivas & Carrefour adapter fixtures detect products | Adapter unit tests + `extension-and-surfaces.spec.ts` | Add deterministic fixture smoke assertion in `smoke-zero-trust.test.ts` |
| **S4** Clinician signs profile -> DPT issued -> extension applies thresholds (no condition strings) | Partial (`p1-cia-exchange-etl.test.ts` + `wp06`) | End-to-end integration test in `smoke-zero-trust.test.ts` (updated to authenticated + DD-9 proof in Wave 1) |
| **S5** Synthetic CAD role sign-in sees only its own nav & data | Partial (`cad-blueprint-phase4.test.ts` legacy) | Add synthetic `@example.test` OIDC/BFF nav + data isolation test in `smoke-zero-trust.test.ts` |
| **S6** Patient consent grant/revoke C1–C4 with I5 semantics | Partial (`wp13`) | Add C1–C4 grant & C2/C3/C4 revoke preserves C1 DPT test (failing-first for RB-03/RB-17 -> green W1) |
| **S7** Telemetry ingest accepts C2-consented events & rejects non-consented | `wp13-gateway-bronze-ingest.test.ts` | Assert C2 immediate reject on revoke (no 30s stale cache bypass) |
| **S8** `verify-audit-chain` passes across mixed pre/post-migration rows | Partial (`p0-foundation.test.ts`) | Add `hash_version` v1 + v2 mixed chain test + tamper-detection mutation test |
| **S9** T5 retail report requires `k >= 20` and `orders >= 10` per cell | `p3-analytics-validation-enclaves.test.ts` | Add server-computed API endpoint test + failing-first `cohort_records` rejection (Wave 4) |
| **S10** Swap recommendation requires `review_state >= ESTIMATED` & never reads sponsorship before Stage 1 | Partial (`p3-analytics-validation-enclaves.test.ts`) | Explicit Stage-1 firewall + `review_state < ESTIMATED` fail-closed test in `smoke-zero-trust.test.ts` |

---

## 4. Legacy Test Migration Log (Only Updated When Blueprint Explicitly Changes Privilege)

| Existing Test File | Reason Updated | Finding ID | Target Wave |
|---|---|---|---|
| `src/ui/src/app/__tests__/p2-scoring-adaptation-bff.test.ts` | Updated `/api/bff/edge/profile-token` call to use clinician-generated single-use `link_code` + Ed25519 DPoP proof per DD-9, and passed registered `c1_consent_ref: 'cr_c1_p2'` on `/api/bff/clinical/profile/compile` per RB-04 | `RB-01`, `RB-04` | Wave 1 (`T-1.1`, `T-1.4`) |
| `src/ui/src/app/__tests__/cad-blueprint-phase4.test.ts` | Tests legacy 7x12 matrix & `shared/authz.ts` (`super_admin` tenants/targets, `tenant_admin` patient_directory/health_modes) | `RB-05`, `RB-08` | Wave 3 / Wave 5 |
| `src/ui/src/app/__tests__/wp05-server-trust.test.ts` | Imports `shared/authz.ts`, `shared/rbac.ts`, legacy `app_role` slugs | `RB-05`, `RB-12` | Wave 3 / Wave 5 |
| `src/ui/src/app/__tests__/claims-contract.test.ts` | Tests `ver: 1`, `auditor_scope: 'platform'`, legacy 7 `app_role` slugs | `RB-05`, `RB-08`, `RB-12` | Wave 3 |
| `src/ui/src/app/__tests__/cad-phase5-consent.test.ts`, `src/ui/src/app/__tests__/wp05-server-trust.test.ts` | Updated retired `'diary'` -> `'payer_sharing'` (`C3`) and `'payer_analytics'` -> `'aggregate_improvement'` (`C4`) assertions per Blueprint statutory consent taxonomy | `RB-03` | Wave 1 (`T-1.3`) |
| `src/ui/src/app/__tests__/p0-foundation.test.ts`, `wp13-gateway-bronze-ingest.test.ts`, `wp14-bff-auth-audit.test.ts`, `wp15-cad-client-migration.test.ts`, `wp18-observability-canary.test.ts` | Removed `/v1/auth/session` dev mint (`404`) & `tenant_admin` patient_directory mask access (`null`), migrated HTTP test auth to `/v1/auth/pkce-callback` or authenticated session cookies on `/v1/consent/*` & `/v1/canary/*` | `RB-06`, `RB-12`, `RB-18` | Wave 1 (`T-1.5`) |
| `src/ui/src/app/__tests__/p0-foundation.test.ts`, `cad-api-routes.test.ts` | Updated self-cosign code expectation to unified `SELF_COSIGN_FORBIDDEN` (`RB-15`) and passed explicit v2 policy attestation fields on direct `store.appendCadAudit` unit calls (`RB-10`) | `RB-10`, `RB-15` | Wave 2 (`T-2.1`) |
| `src/ui/src/app/__tests__/wave2-audit-and-pep.test.ts` (added) | Added 6 Wave 2 tests covering v1/v2 audit chain hashing, denial/T0 fail-closed logging, `SELF_COSIGN_FORBIDDEN`, and live `opa run --server` 1.4.2 shadow/enforce/fail-closed guarantees (`RB-05`, `RB-08`, `RB-10`, `RB-15`) | `RB-05`, `RB-08`, `RB-10`, `RB-15` | Wave 2 (`T-2.1`–`T-2.3`) |
| `cad-ui-shell.test.ts`, `claims-contract.test.ts`, `wp05-server-trust.test.ts`, `cad-phase2-multitenant.test.ts`, `wp14-bff-auth-audit.test.ts`, `wp15-cad-client-migration.test.ts`, `char-legacy-roles.test.ts` | Migrated assertions from legacy role slugs (`super_admin`, `tenant_admin`, `writing_clinician`, `compliance_auditor`) to SSOT canonical `role:*` slugs, added `DD-3` `modes.approve` split (`role:clinical_lead`), and verified retired `tenant_admin`/`super_admin` fail closed while `hospital_compliance_admin`/`hospital_billing_admin`/`platform_operator` execute legitimate flows | `RB-08`, `DD-3`, `DD-7` | Wave 3 (`T-3.2`–`T-3.3`) |
| `src/ui/src/app/__tests__/wave3-ssot-identity-w7.test.ts` (added) | Added 4 tests verifying SSOT registry/Keycloak parity, retired role blocking at PKCE, DD-7 billing vs compliance split + health-mode lock, W7 Clinical Lead KMPDC attestation (`RB-11`) & 18 SoD pairs, and `S5` across all 18 human roles | `RB-08`, `RB-11`, `S5` | Wave 3 (`T-3.1`–`T-3.3`) |
| `src/ui/src/app/__tests__/char-legacy-roles.test.ts`, `p2-scoring-adaptation-bff.test.ts` | Updated `/bff/clinical/care-logs` payloads with P-16 integrity fields (`channel`, `duration_minutes`, `realtime_ts`) and updated `/bff/enclave/t5/retail-insights` calls to read server-seeded T5 snapshots instead of caller-supplied `category_stats` | `RB-07`, `RB-13`, `S9` | Wave 4 (`T-4.1`–`T-4.2`) |
| `src/ui/src/app/__tests__/wave4-enclaves-quorum-breakglass.test.ts` (added) | Added 4 tests covering T4/T5 enclave isolation & `S9` `k>=20`, `P12_WALL` + `DD-8` dual-reviewer `HIGH_CONFIDENCE` + `S10` unverified sponsorship fail-closed + `DD-3` Clinical Lead veto, P-16 care timelogs + store-persisted revocations/DSRs, and `HsmSigner` partition collision guard + 2-of-3 quorum ceremony + `DD-4` break-glass (`<=4h` + four-eyes + `P18_BREAK_GLASS_READ_ONLY` + post-review) | `RB-07`, `RB-09`, `RB-13`, `S9`, `S10` | Wave 4 (`T-4.1`–`T-4.3`) |
| `cad-blueprint-phase4.test.ts`, `cad-phase2-multitenant.test.ts`, `wp05-server-trust.test.ts`, `claims-contract.test.ts`, `mfa-totp-email-otp.test.ts`, `p0-foundation.test.ts`, `p2-scoring-adaptation-bff.test.ts`, `smoke-zero-trust.test.ts`, `wave1`–`wave3`, `wp13`, `wp14`, `wp16`, `wp18`, `cad-api-routes.test.ts` | Contracted `SHIM-01` & deleted `shared/authz.ts` + `shared/rbac.ts` (`SHIM-06`); migrated all legitimate test assertions from legacy un-prefixed slugs to canonical `role:*` + `PolicyDecisionPoint` + `createEnforcer` + SSOT `ROLE_PERMISSION_MAP` (`session.mjs` `role:patient` fix) | `RB-05`, `RB-08`, `RB-12` | Wave 5 (`T-5.1`) |
