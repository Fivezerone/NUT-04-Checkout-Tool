# L0 `CONTEXT.md` — RBAC Zero-Trust Migration Handoff

> **Last updated:** 2026-12-10 · **Phase:** Programme Complete — Waves 0–5 Verified (`RB-01`–`RB-20` verified) · **Branch:** `rbac/zero-trust-roles`

---

## State of the World (Programme Complete — Wave 5 Exit Summary)

- **Waves 0–5 Complete (`RB-01`–`RB-20` `verified`):**
  - **Wave 5 Contraction (`T-5.1`–`T-5.4`):**
    - Removed `SHIM-01` (`LEGACY_1TO1_ROLE_MAP` & `RETIRED_NO_SHIM_ROLES`) across `oidc.mjs`, `claims.ts`, `capabilities.mjs`, `masks.mjs`, `router.mjs`, `cad-routes.mjs`, `policy-middleware.mjs`, `pdp.mjs`, `server.mjs`, `AuthContext.tsx`, `config/rbac/registry.json`, and `generate-rbac-artifacts.mjs`; deleted `src/shared/authz.ts` + `src/shared/rbac.ts` (`SHIM-06`), migrated all test suites to canonical `role:*`, fixed `session.mjs` `role:patient` MFA exemption, and added CI gate `npm run check:census` (`0` retired slugs across 176 runtime/config files).
    - Applied & rollback/db-reset verified `db/migrations/0013_contract_harden_zones_and_retire_premium.sql` (purged suspended quarantined rows, added `tenant_members_role_canonical`, `FORCE ROW LEVEL SECURITY` on core multi-tenant tables, retired `public.payments`/`public.catalog_premium`/`public.users.is_premium`, provisioned `zone1_clinical_rw`..`zone4_enclave_ro` `NOLOGIN NOBYPASSRLS`), repaired `scripts/check-rls-policies.mjs` (`npm run check:rls`).
    - Aligned `src/extension/manifest.json` & `compliance/manifest-permissions.lock.json` (`sidePanel`, dropped unused `scripting`, added `https://api.nutriscore.co.ke/*`), extended `infra/network-policies.yaml` with `enclave` + `opa-policy` policies, removed `/functions/v1/entitlement` calls (`entitlement.js`), wrote `Docs/adr/018-manifest-lock-and-zone-isolation.md`, and updated `AGENTS.md`, `CLAUDE.md`, `README.md`, `Docs/operations/rollback-procedures.md`, and `Docs/rbac-migration/*`.
- **Working tree note:** Uncommitted pre-existing `Docs/` reorganization + `src/extension.rar` on `rbac/zero-trust-roles` — kept untouched.
- **Deployment context (confirmed):** Local dev/CI only (no live pilot DB, no production Keycloak users or consent rows yet).

---

## Next Three Actions

1. Code review & merge `rbac/zero-trust-roles` when ready (`.\bin\nut.ps1 ci` & `.\bin\nut.ps1 extension` verified green).
2. During staging/production rollout, provision initial human seats (`platform_operator` pair, `clinical_lead`, `hospital_compliance_admin`, `key_custodian` seats) before minting tokens.
3. Monitor `audit.ledger` v2 rows & OPA decision logs per `Docs/operations/BREAK_GLASS_AND_KEY_CEREMONY_RUNBOOK.md`.

---

## Open Blockers / Pending Sign-off

- None for Waves 0–2 (all DD-1…DD-11 approved; CI green).

---

## Exact Commands to Resume (Host Isolation — Rule R4)

```powershell
# Full CI quality gates (20 steps)
.\bin\nut.ps1 ci

# Start / stop local Docker stack
.\bin\nut.ps1 up -d
.\bin\nut.ps1 down

# Reset DB migrations via dbmate
.\bin\nut.ps1 db-reset

# Run Vitest / typecheck / lint inside toolchain
docker compose exec toolchain npm run test
docker compose exec toolchain npm run typecheck
docker compose exec toolchain npm run lint
```

---

## Do-Not-Break List (§1 North-Star Invariants)

- **N1:** Extension Nutri-Score grading works 100% offline; no new server call on scoring path.
- **N2 (P2):** Only a licensed `role:writing_clinician` decision changes/signs clinical limits.
- **N3 (I1):** Commercial code never reads/writes Stage 1, weights, or guideline library.
- **N4 (I2):** Zero diagnosis, condition string, or biomarker in DPTs, telemetry, enclaves, logs, or ledgers.
- **N5 (I3):** Catalogue review (`role:catalogue_reviewer`) walled off from sponsorship.
- **N6 (I4):** Fixed non-adverse enclave reports only; no ad hoc queries.
- **N7 (I5):** Revoking C2/C3/C4 never revokes C1 care tokens.
- **N8:** Fail closed on unknown role, missing scope, unreachable OPA, or failed T0-read audit write.
- **N9:** Kenyan residency (`network.region == "KE"`) for Zones 1–4.
- **N10:** `audit.ledger` is append-only WORM (`hash_version` v1/v2); never rewrite historic rows.
