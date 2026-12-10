# ADR-015: Single-Source-of-Truth Zero-Trust RBAC Registry & Governance

- **Status:** Accepted (Wave 0 Foundation — Approved 2026-12-10)
- **Deciders:** Project Lead, Security & Privacy Lead, Clinical Lead
- **Supersedes in part:** [ADR-008](008-multi-tenant-cad-identity.md) (replaces legacy 7-role taxonomy & `super_admin` RLS bypass with canonical 18 human roles + `svc:*` identities)

---

## Context

Static audit of NUT-04 identified 11 divergent role registries across PostgreSQL SQL `CHECK` constraints, RLS policies, `services/api/src/bff/pdp.mjs`, `services/api/src/bff/oidc.mjs`, `services/api/src/bff/capabilities.mjs`, `services/api/src/bff/masks.mjs`, `src/shared/claims.ts`, `src/shared/claims.schema.json`, `src/shared/authz.ts` / `rbac.ts` (dead code), `src/ui/src/cad/navigation.ts`, and `infra/keycloak-realm.json` (`RB-05`). These duplicates caused conflicting privileges (e.g., `viewing_dietician` permitted to sign profiles via resource-only matrix checks, `tenant_admin` permitted to modify clinical health modes, and `super_admin` bypassing tenant walls).

Additionally, confirmed Design Decisions `DD-1`–`DD-3`, `DD-5`–`DD-8` establish formal governance splits across hospital compliance, billing, clinical licence attestation, catalogue review, and platform operations.

---

## Decision

1. **Single Authoritative Registry (`config/rbac/registry.json`):**
   - Exactly **18 canonical human roles (`role:*`)** split across **Domain A (Customer / External / Governance)** and **Domain B (Platform Staff & Custodians)**, plus explicit **`svc:*` service-account identities** and `org_kind` values (`hospital`, `insurer`, `retailer`, `cpg`, `evaluator`, `independent`, `platform`).
   - Defines all valid `resource:action` permissions, zone classifications (`1..4`), data tiers (`T0..T5`), mandatory consent gates, and all **18 Separation-of-Duties (SoD) conflict pairs**.
   - **Code Generation & Zero Drift:** All runtime and policy artifacts (`policy/data.json`, TypeScript union types, `claims.schema.json`, BFF capabilities, CAD navigation gates, Keycloak realm role definitions, SQL `iam.roles` seed, and documentation tables) are generated from `config/rbac/registry.json` via `scripts/generate-rbac-artifacts.mjs`. CI enforces zero drift via `scripts/check-rbac-drift.mjs`.

2. **Confirmed Role Governance Boundaries (`DD-1`, `DD-2`, `DD-3`, `DD-5`, `DD-6`, `DD-7`, `DD-8`):**
   - **`tenant_admin` Split (`DD-7`):** Split into mutually exclusive `role:hospital_compliance_admin` and `role:hospital_billing_admin` (SoD enforced). Neither may hold `role:writing_clinician`.
   - **Hospital Staff Provisioning (`DD-1`, `DD-2`):** W7 workflow requires compliance admin request -> `role:clinical_lead` `KMPDC` licence attestation (for clinicians) -> dual-control `role:platform_operator` execution (`granted_by != approved_by`) with PostgreSQL SoD trigger enforcement (`iam.enforce_sod()`). Self-attested `licence_verified` is banned (`RB-11`).
   - **`super_admin` Abolition (`RB-08`):** Replaced by JIT dual-control `role:platform_operator` + `role:cto` + metadata-scoped `role:security_privacy_lead`; no role bypasses `app_private.apply_tenant_wall`.
   - **Clinical Authority & Overrides (`DD-3`, `DD-5`):** Only licensed `role:writing_clinician` decisions alter patient limits (`P2`); out-of-bounds guideline overrides require `role:clinical_lead` approval; potassium/phosphorus targets retain second-clinician co-sign (`SELF_COSIGN_FORBIDDEN`, `RB-15`).
   - **Enclaves, Catalogue & Regulators (`DD-6`, `DD-8`):** `role:security_privacy_lead` signs off T4/T5 enclave template releases; `HIGH_CONFIDENCE` catalogue verification requires a second `role:catalogue_reviewer`; `role:cpg_brand_sponsor` slots are subject to `role:clinical_lead` veto and strictly walled off from `catalogue_reviewer`; regulator access (`ODPC`/`DHA`) routes exclusively through lawful requests handled by `role:general_counsel` + `role:security_privacy_lead`.

---

## Consequences

- **Positive:** Eliminates role drift across frontend, BFF, OPA, Keycloak, and Postgres; cleanly enforces clinical authority, SoD, and multi-org boundaries.
- **Negative / Managed Trade-offs:** Requires coordinated Wave 3 cutover of Keycloak realm mappers, Postgres RLS policies, and CAD capability tables with a time-boxed 1:1 translation shim (`SHIM-01`, excluding `tenant_admin` & `super_admin`, which fail closed).
