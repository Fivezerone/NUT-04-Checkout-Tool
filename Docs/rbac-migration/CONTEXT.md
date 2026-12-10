# L0 `CONTEXT.md` — RBAC Zero-Trust Migration Handoff

> **Last updated:** 2026-12-10 · **Phase:** Wave 2 Exit (`T-2.1`–`T-2.3` complete: `RB-05, RB-10, RB-15` enforced) / Wave 3 Entry · **Branch:** `rbac/zero-trust-roles`

---

## State of the World (Wave 2 Exit Summary)

- **Wave 0, Wave 1 & Wave 2 Complete:**
  - `openpolicyagent/opa:1.4.2` pinned by digest in `docker/toolchain.Dockerfile` AND configured as `opa` service in `compose.yaml` (`policy/` mounted read-only); `npm run check:opa` (`60/60` Rego tests) and `npm run check:routes` (`89` route branches scanned, **0 unguarded**) are wired into `package.json` `"ci"` (**22 total CI gates**).
  - **Enforced Findings Through Wave 2:** All Wave 1 P0s (`RB-01`, `RB-02`, `RB-03`, `RB-04`, `RB-06`, `RB-12`, `RB-17`, `RB-18`) PLUS Wave 2 (`RB-05` unified `policy-middleware.mjs` `enforce()` PEP wired across `server.mjs`, `router.mjs`, `cad-routes.mjs` with `SHIM-02` `shadow->enforce`; `RB-10` `hash_version` 1/2 WORM audit verifier + T0 read fail-closed `500 AUDIT_UNAVAILABLE`; `RB-15` unified `SELF_COSIGN_FORBIDDEN` + `P10_FOUR_EYES` platform tenant-switch enforcement).
  - Wave 2 tests (`wave2-audit-and-pep.test.ts`: 6 tests including live `opa run --server` shadow diffs, enforce mode denials/allows, and OPA-unreachable fail closed) + `Docs/adr/016-opa-pep-and-edge-auth.md` landed.
- **Working tree note:** Uncommitted pre-existing `Docs/` reorganization + `src/extension.rar` on `rbac/zero-trust-roles` — kept untouched.
- **Deployment context (confirmed):** Local dev/CI only (no live pilot DB, no production Keycloak users or consent rows yet).

---

## Next Three Actions

1. **Wave 3 `T-3.1` (SSOT Registry & Generator):** Create `config/rbac/registry.json` (18 human `role:*`, `svc:*`, SoD pairs, zones, tiers, consent gates), `scripts/generate-rbac-artifacts.mjs` (generating `policy/data.json`, TypeScript unions, `claims.schema.json`, capabilities/nav/masks keys, Keycloak role definitions, SQL role seeds), and `scripts/check-rbac-drift.mjs` (wired into `ci`).
2. **Wave 3 `T-3.2` (DB & Keycloak Identity Expand):** Write `dbmate` migrations `0010` + `0012` (`iam.roles`, `iam.role_assignments` + SoD trigger, `iam.org_kind`, `clinical.treatment_relationships`, `apply_tenant_wall` re-applied across all wall tables with no `super_admin` bypass), update `infra/keycloak-realm.json` (18 roles + `org_kind` mapper + synthetic `@example.test` users), add `SHIM-01` in `oidc.mjs`.
3. **Wave 3 `T-3.3` (CAD UI, W7 Provisioning & Matrix Tests):** Update `masks.mjs`, `capabilities.mjs`, `navigation.ts`, `UserManagementView.tsx`, W7 clinical-lead KMPDC attestation + dual-control provisioning workflow, migrate legacy tests, verify CAD bundle `<= 110 KB` gz and `S5`.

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
