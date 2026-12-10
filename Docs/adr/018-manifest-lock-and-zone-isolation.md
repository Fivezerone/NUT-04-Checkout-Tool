# ADR-018: MV3 Manifest Permission Lock Resolution, Per-Zone DB Roles & Premium Retirement

- **Status:** Accepted
- **Date:** 2026-12-10
- **Relates To:** ADR-001 (Decommission Supabase), ADR-004 (Side Panel Permission), ADR-015..ADR-017 (Zero-Trust RBAC)
- **Findings Closed:** RB-14, RB-16, RB-19, RB-20 (Wave 5 Contraction)

## Context

Prior to Wave 5:
1. `src/extension/manifest.json` requested `scripting` (unused in extension scripts) while omitting the explicit Kenyan API gateway host `https://api.nutriscore.co.ke/*` in `compliance/manifest-permissions.lock.json` (`RB-14`).
2. `infra/network-policies.yaml` covered only `commercial`, `clinical`, and `exchange`, omitting Zone 4 `enclave` and `opa-policy` isolation (`RB-14`).
3. Database schema `0001_baseline.sql` still carried empty retired patient-monetization artifacts (`public.payments`, `public.catalog_premium`, `public.users.is_premium`), while `src/extension/entitlement.js` referenced dead Supabase path `/functions/v1/entitlement` (`RB-16`, `RB-20`).
4. `scripts/check-rls-policies.mjs` referenced stale table names and was omitted from `package.json` `"ci"` (`RB-19`).

## Decision

1. **Manifest & Lock Alignment (`RB-14`):**
   - Dropped unused `"scripting"` from `manifest.json` and `compliance/manifest-permissions.lock.json`, retaining `["alarms", "storage", "sidePanel"]` (matching `ADR-004`), and added explicit gateway host `"https://api.nutriscore.co.ke/*"` approved by `role:security_privacy_lead`.
   - Enforced zero wildcard/forbidden permissions (`tabs`, `history`, `webRequest`, `cookies`, `clipboard*`, `<all_urls>`) via `npm run check:manifest-permissions`.

2. **Zone DB Roles & NetworkPolicies (`RB-14`, `RB-19`):**
   - Migration `0013_contract_harden_zones_and_retire_premium.sql` provisions `zone1_clinical_rw`, `zone2_exchange_rw`, `zone3_commercial_rw`, `zone4_enclave_ro` (`NOLOGIN NOBYPASSRLS NOINHERIT`), revokes `service_role` from PostgREST `authenticator`, and enforces `FORCE ROW LEVEL SECURITY` on `public.tenants`, `public.tenant_members`, `public.users`, `public.audit_log`, and `iam.role_assignments`.
   - `infra/network-policies.yaml` adds `enclave` (egress restricted to read-only `gold` subnet + `audit` + DNS, zero `clinical` access) and `opa-policy` default-deny policies.
   - Repaired `scripts/check-rls-policies.mjs` (`npm run check:rls`) checks all 17 tenant-walled tables + 15 `FORCE ROW LEVEL SECURITY` tables + zero `super_admin` bypasses on every CI run.

3. **Retire Patient Premium Remnants (`RB-16`, `RB-20`):**
   - Removed `public.payments`, `public.catalog_premium`, and `public.users.is_premium` (guarded by empty-table checks in `0013`), updated `public.catalog_release_publish()`, removed `/functions/v1/entitlement` calls from `src/extension/entitlement.js`, and deleted dead `verifyPremiumToken` from `settings.ts`.

## Consequences

- Zero paid-tier clinical/shopping gates remain; clinician-signed DPTs govern personalized scoring offline (`N1`, `N2`).
- Legacy role shims (`SHIM-01`, `SHIM-06`) and transitional DB constraints are cleanly contracted with zero residual bypasses.
