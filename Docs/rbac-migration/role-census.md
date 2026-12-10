# L2 `role-census.md` — Legacy Role Slug Census

Baseline scan across `src/`, `services/`, `db/`, `infra/`, `scripts/`, `compliance/`, `e2e/` (excluding `node_modules/`, `dist/`, `dist-ui/`, `docs/`).

| Legacy slug | Before total | Breakdown by area | Canonical target | Target action | End-state target |
|---|---:|---|---|---|---|
| `super_admin` | **103** | `shared=5, test=26, ui_cad=17, api=33, sql=21, infra=1` | **none** (`role:platform_operator` JIT + `role:cto`) | Eliminate completely; fail closed in shim; quarantine DB rows | **0** (except migration history/ADRs) |
| `tenant_admin` | **98** | `shared=4, test=24, ui_cad=16, api=32, sql=21, infra=1` | `role:hospital_compliance_admin` / `role:hospital_billing_admin` | Split per person; fail closed in shim; remove clinical & commercial perms | **0** (except migration history/ADRs) |
| `writing_clinician` | **155** | `shared=6, test=84, ui_cad=19, api=28, sql=16, infra=2` | `role:writing_clinician` | Migrate to `role:` prefix; dated 1-release shim; add P-02 relationship check | **0** unprefixed (except dated shim) |
| `viewing_dietician` | **57** | `shared=5, test=14, ui_cad=15, api=14, sql=7, infra=2` | `role:clinical_staff_dietitian` | Rename with 1-release shim; remove `clinical_profile:sign`/`write` | **0** (except dated shim) |
| `compliance_auditor` | **59** | `shared=7, test=16, ui_cad=12, api=14, sql=9, infra=1` | `role:hospital_compliance_admin` (tenant) / `role:security_privacy_lead` (platform) | Migrate tenant scope via 1-release shim; re-provision platform scope; drop `auditor_scope` | **0** (except dated shim) |
| `commercial_stakeholder` | **52** | `shared=4, test=22, ui_cad=15, api=9, sql=1, infra=1` | `role:retailer_enclave_consumer` (default) + `role:insurer_enclave_consumer` + `role:cpg_brand_sponsor` | Split into 3 enclave/cpg roles; move out of hospital tenants; dated retail shim | **0** (except dated shim) |
| `patient` | **300** | `other=7, shared=27, test=136, ui_cad=61, api=44, sql=5, infra=4, script=16` | `role:patient` | Migrate role values to `role:patient` with dated shim (keep non-role prose/patient_uuid identifiers distinct) | **0** legacy role-slug comparisons |
| `service` | **54** | `other=9, shared=3, test=19, ui_cad=4, api=11, sql=2, infra=4, script=2` | `svc:*` (11 service identities) | Replace pseudo-role with authenticated `svc:*` workload identities | **0** role-slug `service` |

### Key Registry Locations (11 duplicated registries -> 1 generated SSOT)

1. `src/shared/claims.ts:4-12` (`CAD_ROLES`)
2. `src/shared/claims.schema.json:15-21`
3. `infra/keycloak-realm.json:55-101`
4. `db/migrations/0001_baseline.sql:209-213` (`tenant_members.role` CHECK)
5. `services/api/src/bff/oidc.mjs:129-137` (`VALID_ROLES`)
6. `services/api/src/bff/pdp.mjs:5-35` (`ROLE_ALLOW_MATRIX`)
7. `services/api/src/bff/capabilities.mjs:6-149` (`CAPABILITY_CATALOG`)
8. `services/api/src/bff/masks.mjs:7-85` (`RESOURCE_FIELD_ALLOWLIST`)
9. `src/shared/authz.ts:112-197` (`PERMISSIONS`, `CLEARANCE` — dead code, tests only)
10. `src/ui/src/cad/navigation.ts:14-22`, `src/ui/src/cad/components/Navigation.tsx:7-15`, `src/ui/src/cad/types.ts`
11. `src/ui/src/cad/views/UserManagementView.tsx:18-32` (`PROVISIONABLE_ROLES`)
