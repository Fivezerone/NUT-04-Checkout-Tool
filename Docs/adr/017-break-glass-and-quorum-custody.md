# ADR-017: Break-Glass Read-Only Grants & Partitioned 2-of-3 Quorum Key Custody

- **Status:** Accepted
- **Date:** 2026-12-10
- **Supersedes / Relates To:** ADR-010 (Dietary Profile Token Cryptography), ADR-012 (Append-Only WORM Audit Chain), ADR-016 (OPA PEP & Edge Authentication)
- **Findings Closed:** RB-07, RB-09, RB-13 (Wave 4)
- **Decisions Implemented:** DD-3 (Clinical Lead Sponsorship Veto), DD-4 (Break-Glass Limits), DD-8 (Dual Catalogue Review)

## Context

Prior to Wave 4:
1. Emergency clinical access paths had no bounded TTL, no dual-control approver, no mandatory DPO/Compliance alert, and no read-only enforcement (`P-18`).
2. `HsmSigner` allowed fallback or co-resident retail/payer keys (`K_MASTER_RETAIL` / `K_MASTER_PAYER`), and key rotation could be executed unilaterally without cryptographic custodian quorum (`RB-09`).
3. Enclave routes (`/bff/enclave/t4/outcomes`, `/bff/enclave/t5/retail-insights`) trusted caller-supplied `cohort_records` / `category_stats`, while revocations, DSR requests, and care logs lived in ephemeral `_bffState` without billing-integrity channel/duration metadata (`RB-07`, `RB-13`).

## Decision

1. **Break-Glass Read-Only Grants (`DD-4`, `P-18`):**
   - Requests are bounded to `ttl_seconds <= 14400` (4 hours max) and write a `ALERT_DPO_AND_COMPLIANCE_ADMIN` audit event immediately on creation (`POST /bff/admin/break-glass/request`).
   - Approval (`POST /bff/admin/break-glass/:grantId/approve`) enforces four-eyes separation (`FOUR_EYES_VIOLATION` when approver === requester).
   - Active break-glass grants carry `read_only = TRUE` in `iam.break_glass_grants`; the PEP middleware (`policy-middleware.mjs`) queries active grants via `grants.activeFor(actorId)` and blocks any clinical write (`P18_BREAK_GLASS_READ_ONLY`, HTTP `403`).
   - Post-event compliance review is recorded on `POST /bff/admin/break-glass/:grantId/review` (`<= 24h` SLA tracked by `review_due_at`).

2. **Partitioned HSM Key Custody & 2-of-3 Custodian Quorum (`RB-09`):**
   - `HsmSigner` strictly enforces disjoint master keys for retail (`K_ret`) vs payer (`K_pay`) partitions (`KEY_PARTITION_COLLISION` thrown at boot if identical).
   - Key rotation executes through `POST /bff/admin/key-ceremonies` (`role:platform_operator`), `POST /bff/admin/key-ceremonies/:id/approve` (`role:key_custodian` across distinct custodian identities and distinct custodian seats: `security_privacy_lead`, `clinical_lead`, `hospital_dpo_custodian`), and `POST /bff/admin/key-ceremonies/:id/complete` backed by PostgreSQL trigger `iam.enforce_quorum()` (`>= 2` distinct approvals).

3. **Enclave Isolation, Catalogue Governance & Persistent State (`RB-07`, `RB-13`, `DD-3`, `DD-8`):**
   - Enclave endpoints reject any caller-supplied `cohort_records`, `category_stats`, `categories`, or `report` payloads (`403`) and compute strictly from `gold.enclave_t4_cohort_inputs` / `gold.enclave_t5_category_inputs` enforcing `k >= 20`, `orders >= 10`, and `linkage_risk <= 0.09` (`S9`).
   - Catalogue submissions force `review_state = 'UNVERIFIED'`, `HIGH_CONFIDENCE` requires two distinct `role:catalogue_reviewer` approvals (`DUAL_REVIEW_REQUIRED`), sponsorship slots fail closed on unverified SKUs (`S10`), and `role:clinical_lead` holds immediate veto power (`DD-3`).
   - Revoked JTIs (`exchange.revoked_jtis`), DSR requests, and care logs (`clinical.care_logs` with P-16 `channel`, `duration_minutes`, `realtime_ts` and passive-telemetry rejection) are persisted in the store across restarts.

## Consequences

- No single principal can inspect emergency records unmonitored, rotate signing partitions unilaterally, spoof enclave metrics, or monetize unverified SKUs.
- All stateful workflows serialize into PostgreSQL tables deployed in migration `0012_enclave_breakglass_quorum_persistence.sql`.
