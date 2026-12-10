# L0 `CONTEXT.md` — RBAC Zero-Trust Migration Handoff

> **Last updated:** 2026-12-10 · **Phase:** Wave 1 Exit / Wave 2 Entry (`RB-01, RB-02, RB-03, RB-04, RB-06, RB-12, RB-17, RB-18` enforced) · **Branch:** `rbac/zero-trust-roles`

---

## State of the World (Wave 1 Exit Summary)

- **Wave 0 & Wave 1 Complete:**
  - `openpolicyagent/opa:1.4.2` pinned by digest in `docker/toolchain.Dockerfile`; `.\bin\nut.ps1 opa test docs/rbac-migration/bundle/nutriscore_rbac_bundle/policy -v` passes **55/55**.
  - **P0 Findings Enforced & Verified:** `RB-01` (DPT auth + DPoP/OIDC + subject-bound C1), `RB-02` (session-derived consent/telemetry/DSR routes + ownership check), `RB-03`/`RB-17`/`DD-11` (statutory `C1`–`C4` semantics, I5 independent revocation, zero 30s positive cache, extension C2 revoke preserves C1 DPT), `RB-04` (action-aware PDP, licensed `writing_clinician` signing, mandatory C1 compile consent, prod `OPA_URL` fail-closed), `RB-06` (`GET /v1/patients` clinical-only, `GET /v1/targets` patient self-scoped), `RB-12` (`UNKNOWN_ROLE` fail-closed, `/v1/auth/session` deleted, `AuthContext` `tenant_admin` fallback removed), `RB-18` (authenticated + PDP `/v1/metrics`, `/v1/consent/*`, `/v1/canary/*` without `strictAuth` bypass).
  - Security regression suite `src/ui/src/app/__tests__/wave1-security-regressions.test.ts` (17 tests) + `S1`–`S10` + 7 legacy characterization flows green.
- **Working tree note:** Uncommitted pre-existing `Docs/` reorganization + `src/extension.rar` on `rbac/zero-trust-roles` — kept untouched.
- **Deployment context (confirmed):** Local dev/CI only (no live pilot DB, no production Keycloak users or consent rows yet).

---

## Next Three Actions

1. **Wave 2 `T-2.1` (RB-10, RB-15):** Implement `hash_version` v1/v2 WORM audit verifier (`audit/verifier.mjs`, `pg-store.mjs`, `scripts/verify-audit-chain.mjs`), fail closed on missing `policy_*` or failed T0 read audit write, and normalize `SELF_COSIGN_FORBIDDEN` + 403 audit log across `store.mjs`/`pg-store.mjs`/`cad-routes.mjs`.
2. **Wave 2 `T-2.2` (RB-05, RB-18):** Adapt `policy/{authz.rego, sod.rego, data.json, authz_test.rego}`, wire `opa:1.4.2` service in `compose.yaml`, wrap all routes with `services/api/src/bff/policy-middleware.mjs` (`SHIM-02` shadow -> `L11` diff log).
3. **Wave 2 `T-2.3`:** Flip `OPA_ENFORCE_<GROUP>` route groups to enforce after 0 unexplained diffs in `L11`, enforce `check-route-coverage.mjs --enforce` in CI, and write `docs/adr/016-opa-pep-and-edge-auth.md`.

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
