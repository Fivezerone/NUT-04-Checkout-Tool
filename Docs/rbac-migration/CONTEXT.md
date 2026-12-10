# L0 `CONTEXT.md` — RBAC Zero-Trust Migration Handoff

> **Last updated:** 2026-12-10 · **Phase:** Wave 4 Exit (`T-4.1`–`T-4.3` complete: `RB-07, RB-09, RB-13, DD-3, DD-4, DD-8, P-16, P-18` enforced) / Wave 5 Entry · **Branch:** `rbac/zero-trust-roles`

---

## State of the World (Wave 4 Exit Summary)

- **Waves 0–4 Complete:**
  - **Enclaves, Catalogue & Clinical Lead Veto (`T-4.1`):** Enclave T4/T5 endpoints (`router.mjs`) strictly reject caller-supplied `cohort_records`/`category_stats`/`report` and compute from server-persisted enclave snapshots (`k>=20`, `orders>=10`, `linkage_risk<=0.09`). Non-reviewers fail `P12_WALL` (`403`), `HIGH_CONFIDENCE` requires dual distinct `role:catalogue_reviewer` (`DD-8`), unverified SKUs cannot receive sponsorship slots (`S10`), and `role:clinical_lead` exercises veto authority (`DD-3`).
  - **Postgres Persistence & Care Timelog Integrity (`T-4.2`):** Applied & rollback-verified `db/migrations/0012_enclave_breakglass_quorum_persistence.sql` (`up`/`rollback`/`up` on Postgres 16); `revoked_jtis`, `dsr_requests`, `care_logs` (P-16 `channel`, `duration_minutes`, `realtime_ts`, passive-telemetry block), `break_glass_grants`, and `key_ceremonies` persist via `store.mjs`/`pg-store.mjs`.
  - **2-of-3 Quorum Key Custody & Break-Glass (`T-4.3`):** `HsmSigner` enforces `KEY_PARTITION_COLLISION` separation between `K_ret`/`K_pay` and 2-of-3 distinct custodian-seat rotation via `/bff/admin/key-ceremonies/*` (`iam.enforce_quorum()`). Break-glass routes enforce `<=4h` TTL, immediate DPO/Compliance audit alert, four-eyes approval (`FOUR_EYES_VIOLATION`), `P18_BREAK_GLASS_READ_ONLY`, and post-review (`Docs/adr/017-break-glass-and-quorum-custody.md`, `Docs/operations/BREAK_GLASS_AND_KEY_CEREMONY_RUNBOOK.md`).
- **Working tree note:** Uncommitted pre-existing `Docs/` reorganization + `src/extension.rar` on `rbac/zero-trust-roles` — kept untouched.
- **Deployment context (confirmed):** Local dev/CI only (no live pilot DB, no production Keycloak users or consent rows yet).

---

## Next Three Actions

1. **Wave 5 `T-5.1` (Contraction — Shims & Dead Authz Modules):** Remove `SHIM-01` (`LEGACY_1TO1_ROLE_MAP` & fallback branches), delete `src/shared/authz.ts` + `src/shared/rbac.ts` (`SHIM-06`) & `LegacyCadRole`, and migrate legacy role test imports (`cad-blueprint-phase4`, `cad-phase2-multitenant`, `wp05-server-trust`).
2. **Wave 5 `T-5.2` (DB `0013` Zone Roles, RLS Checker & Premium Drop — `RB-14, RB-16, RB-19`):** Add & `db-reset`-test `0013_contract_harden_zones_and_retire_premium.sql`, repair `scripts/check-rls-policies.mjs` and wire it + `verify-audit-chain` into CI.
3. **Wave 5 `T-5.3`–`T-5.4` (Manifest Lock, Network Policies, Final Census & Docs — `RB-14, RB-16, RB-20`):** Align `manifest.json` + `manifest-permissions.lock.json` (`ADR-018`), update `infra/network-policies.yaml`, remove `/functions/v1/entitlement` & `is_premium`, add legacy-slug census CI check (`L2`), update `AGENTS.md`/`CLAUDE.md`/`README.md`/`CHANGELOG.md`/`ROLLBACK_RUNBOOK.md`, run final `.\bin\nut.ps1 ci`.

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
