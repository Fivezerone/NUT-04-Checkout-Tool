# L0 `CONTEXT.md` — RBAC Zero-Trust Migration Handoff

> **Last updated:** 2026-12-10 · **Phase:** Wave 1 (P0 Critical Findings; Wave 0 Complete & Verified) · **Branch:** `rbac/zero-trust-roles` (base `9245ef7a`)

---

## State of the World (Wave 0 Exit Summary)

- **Wave 0 Complete:**
  - `openpolicyagent/opa:1.4.2` pinned by digest in `docker/toolchain.Dockerfile`; `.\bin\nut.ps1 opa test docs/rbac-migration/bundle/nutriscore_rbac_bundle/policy -v` passes **55/55**.
  - `docs/adr/015-zero-trust-rbac-registry.md` authored.
  - `scripts/check-route-coverage.mjs` baseline: 52 route branches (`PEP-guarded: 12 | Legacy-guarded: 23 | Public-reviewed: 5 | Unguarded: 12`).
  - Objective smoke suite (`src/ui/src/app/__tests__/smoke-zero-trust.test.ts`, S2–S10) & legacy 7-role characterization suite (`src/ui/src/app/__tests__/char-legacy-roles.test.ts`) passing on unchanged code (**76/76 files, 1,258/1,258 tests, 20/20 CI gates green**).
  - Budgets: popup 35.7 KB (≤40), sidepanel 36.47 KB (≤60), dashboard 63.78 KB (≤70), cad 88.53 KB (≤110).
- **Working tree note:** Uncommitted pre-existing `Docs/` reorganization + `src/extension.rar` on `rbac/zero-trust-roles` — kept untouched.
- **Deployment context (confirmed):** Local dev/CI only (no live pilot DB, no production Keycloak users or consent rows yet).

---

## Next Three Actions

1. **Wave 1 `T-1.3` (RB-03, RB-17, DD-11):** Fix consent taxonomy (`payer_sharing='C3'`, `aggregate_improvement='C4'`), purpose-aware JTI revocation (I5), `src/extension/background.js` C2 revoke handling, zero 30s C2 cache bypass, and Architecture §5.4 alignment.
2. **Wave 1 `T-1.4` (RB-04):** Action-aware `pdp.mjs` (`resource:action`), licensed `writing_clinician` decision on `profile/compile`, and fail-closed prod guard.
3. **Wave 1 `T-1.5` (RB-06, RB-12, RB-18):** Fail-closed OIDC/CAD role resolution, delete `/v1/auth/session` dev mint, scope `/v1/targets` & `/v1/patients`, authenticate `/v1/consent/*` & `/v1/canary/*`.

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
