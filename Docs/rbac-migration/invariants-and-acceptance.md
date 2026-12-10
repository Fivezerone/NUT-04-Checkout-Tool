# L7 `invariants-and-acceptance.md` — Invariants, Predicates & Spec Test Coverage

## 1. North-Star & Security Invariants

| Invariant | Summary | Enforced By (Code + Policy + DB) |
|---|---|---|
| **I1 / N3** | Eligibility before ranking; commercial cannot read/write Stage 1, weights, or guideline library | `P-07` (`P07_FIREWALL` in `authz.rego`), separate `commercial.*` vs `clinical.*` schemas & DB roles |
| **I2 / N4** | Zero diagnosis/condition/biomarker in DPTs, telemetry, enclaves, logs, ledgers | `ALLOWLISTED_KEYS` + `CONDITION_NAMED_PATTERNS` (`token-service.mjs`, `dpt.ts`), closed Shadow DOM, opaque `clinical_code` |
| **I3 / N5** | Money never changes a grade; free patient tier; catalogue review walled from sponsorship | `P-12` (`P12_WALL`), SoD (`sod.rego` & `iam.enforce_sod`), drop `payments`/`catalog_premium`/`is_premium` |
| **I4 / N6** | Non-adverse, fixed reports only (no ad hoc querying for payer/retailer) | `P-08`, `P-09`, `P-13` (`P13_NON_ADVERSE`), server-computed enclaves (`enclave-reports.mjs`, `gold.enclave_t4/t5_reports`) |
| **I5 / N7** | Independent revocation: revoking C2/C3/C4 never revokes C1 care | `P-14` (`P14_INDEPENDENT_REVOCATION`), `router.mjs` C1-only JTI revoke, `background.js` keeps C1 DPT on `C2_REVOKED` (RB-17) |
| **P2 / N2** | Only a licensed `role:writing_clinician` decision changes/signs limits | `P-03` (`P03_CLINICAL_AUTHORITY`, `P03_LICENCE`), `P-05` (`P05_AUTOMATION_BOUNDS`), W7 clinician `KMPDC` licence attestation (`role:clinical_lead`) |
| **P-15 / N9** | Kenyan residency (`network.region == 'KE'`) for Zones 1–4; foreign remote support needs transfer assessment | `P-15` (`P15_RESIDENCY` in `authz.rego`), `check-residency-egress.mjs`, `infra/network-policies.yaml` |
| **P-16** | Care time-log billing integrity (`staff_id == actor`, server/realtime TS, `channel`, `minutes > 0`, non-telemetry source) | `P-16` (`P16_BILLING_INTEGRITY`), DB `CHECK` constraints in `clinical.care_logs` |
| **P-17 / N10** | Every allow/deny audited with real `policy_rule` + `policy_ver`; T0 read fails closed on audit error; WORM hash chain (`v1`+`v2`) | `policy-middleware.mjs` obligations (`AUDIT_DECISION`, `AUDIT_T0_READ_FAIL_CLOSED`), `audit/verifier.mjs` |

---

## 2. ABAC Predicate Matrix (`P-01`…`P-19`)

| Predicate | Rule Code in `policy/authz.rego` | PEP Server-Derived Input Required |
|---|---|---|
| `P-01` | `P01_SCOPE`, `P01_SCOPE_MISSING`, `P01_OWN_RECORD` | `resource_scope.{tenant_id,org_id}`, `subject_is_actor` (never from request body) |
| `P-02` | `P02_NO_RELATIONSHIP`, `P02_READ_ONLY_RELATIONSHIP` | `relationship.{active, can_write}` queried from `clinical.treatment_relationships` |
| `P-03` | `P03_CLINICAL_AUTHORITY`, `P03_LICENCE` | Verified JWT `lic_ok`, or signed `decision.{role, lic_ok}` for `svc:profile_signer` |
| `P-04` | `P04_STEP_UP` | Verified JWT `acr >= 2` + `amr` contains `otp\|webauthn\|mfa` for non-patient human roles |
| `P-05` | `P05_AUTOMATION_BOUNDS` | `change_scope == "weights"`, `auto_weights.{enabled, bounds}` from active clinician profile |
| `P-06` | `P06_CONSENT` | `consent.records[]` queried server-side from `consent_register` (`purpose`, `active`, `patient_ref`, `recipients`) |
| `P-07` | `P07_FIREWALL` | `actor.app_role` / `roles[]` vs `t0_resources \| stage1_resources` |
| `P-08` | `P08_K_ANONYMITY` | `release.{template_fixed, min_cell_shoppers >= 20, min_cell_orders >= 10}` computed server-side |
| `P-09` | `P09_EXPERT_DETERMINATION` | `release.{template_fixed, expert_cert_ref, linkage_risk <= 0.09, min_cell_shoppers >= 20}` |
| `P-10` | `P10_FOUR_EYES`, `P10_COSIGN` | `approvals[]` from DB (`user_id != actor.user_id`), `author_id` from stored target |
| `P-11` | `P11_QUORUM` | `approvals[]` from `iam.key_ceremony_approvals` (`>=2` distinct custodians & seats; requester excluded) |
| `P-12` | `P12_WALL` | `sod.rego` + `input.new_state` check for `nutrition_catalogue` |
| `P-13` | `P13_NON_ADVERSE` | `action != "query"` & `purpose not in {underwriting,pricing,claims_denial,credit}` |
| `P-14` | `P14_INDEPENDENT_REVOCATION` | `cause_purpose not in {C2,C3,C4}` on `dietary_profile_token:revoke` |
| `P-15` | `P15_RESIDENCY` | `zone` lookup + `network.region` from verified gateway/BFF header, never spoofed body |
| `P-16` | `P16_BILLING_INTEGRITY` | `contact.{staff_id, realtime_ts, source, minutes, channel}` validated server-side |
| `P-17` | `AUDIT_DECISION`, `AUDIT_T0_READ_FAIL_CLOSED` | `obligations` executed synchronously by `policy-middleware.mjs` |
| `P-18` | `P18_BREAK_GLASS_REQUIRED`, `P18_BREAK_GLASS_READ_ONLY`, `ALERT_DPO_AND_COMPLIANCE_ADMIN` | Active `iam.break_glass_grants` row (`ttl_s <= 14400`, `approver_id != actor.user_id`, read-only) |
| `P-19` | `P19_PROTOCOL_WINDOW` | Server clock `now` within signed evaluator protocol `[start, end]` |

---

## 3. Acceptance Test Mapping (`T-01`–`T-15`, Focus on Security & RBAC Tests)

| Test ID | Spec Requirement | Existing Automated Coverage | Required New / Upgraded Tests |
|---|---|---|---|
| **T-01** | DPT claims / mint authority | `p1-cia-exchange-etl.test.ts` | `rb01-unauthenticated-mint-401`, `rb01-consent-for-other-patient-403`, Rego `test_consent_not_bound_blocked` |
| **T-02** | Token authenticity & cross-restart revocation | `p1-cia-exchange-etl.test.ts`, `wp06-token-verification.test.ts` | `rb13-revocation-survives-api-restart` (DB `exchange.revoked_jtis`) |
| **T-03 / T-04 / T-05 / T-11..13** | Offline grading, latency, mapping accuracy | `p3-analytics-validation-enclaves.test.ts`, `e2e/acceptance-t03-t06-t08-t13.spec.ts` | Regression smoke checks **S2, S3, S10** stay green after every wave |
| **T-06** | No forbidden capture / commercial isolation | `e2e/acceptance-t03-t06-t08-t13.spec.ts` | Full Domain A/B matrix test; `role:retailer_enclave_consumer` calling `/bff/consent/telemetry` -> 403 |
| **T-07** | Manifest permissions lock | `scripts/check-manifest-permissions.mjs` | Update lock with Security Lead approval (`sidePanel`, 5 hosts, gateway host, drop `scripting`); fail if unapproved delta |
| **T-08** | Consent revocation SLAs & I5 | `wp13-gateway-bronze-ingest.test.ts`, `wp12-telemetry-v2.test.ts`, `e2e/acceptance-t03-t06-t08-t13.spec.ts` | `i5-c3-revoke-keeps-token-valid`, `i5-c4-revoke-keeps-token-valid`, `c2-revoke-immediate-no-30s-cache`, `rb17-ext-c2-revoke-preserves-c1-dpt` |
| **T-09** | Enclave re-identification risk (`k>=20`, `linkage<=0.09`) | `p3-analytics-validation-enclaves.test.ts` | `rb07-caller-cohort-records-rejected` (403/400), Rego `test_rule_p09_fires`, `test_t5_k19_blocked`, **S9** |
| **T-10** | Audit tamper detection, denials, fail-closed T0 read | `p0-foundation.test.ts`, `wp09-cad-interim.test.ts`, `wp19-harnesses-runbooks.test.ts` | **Mutation check:** mutate `policy_decision` / `policy_ver` on `audit.ledger` v2 row -> `verify-audit-chain` MUST fail; mixed v1+v2 chain passes (**S8**) |
| **T-14** | Kenyan residency egress | `scripts/check-residency-egress.mjs` | `p15-non-ke-region-denied`, `network-policies.yaml` structural policy check (incl. enclave namespaces) |
| **T-15** | Backup/restore drill + audit chain verify | `scripts/verify-audit-chain.mjs` | Dual-control JIT operator session gate + `S8` post-restore chain verification |
