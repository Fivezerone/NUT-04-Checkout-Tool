# L0 `CONTEXT.md` — RBAC Zero-Trust Migration Handoff

> **Last updated:** 2026-12-10 · **Phase:** Wave 3 Exit (`T-3.1`–`T-3.3` complete: `RB-08, RB-11, DD-1, DD-2, DD-7` enforced) / Wave 4 Entry · **Branch:** `rbac/zero-trust-roles`

---

## State of the World (Wave 3 Exit Summary)

- **Waves 0–3 Complete:**
  - **SSOT Registry & Zero Drift (`T-3.1`):** Authoritative `config/rbac/registry.json` (`18` human `role:*` + `11` `svc:*` + `18` SoD pairs + `7` `org_kind` values) generates `policy/data.json`, `services/api/src/bff/rbac-generated.mjs`, `src/shared/rbac-generated.ts`, `db/seeds/001_rbac_roles_generated.sql`, and `src/shared/claims.schema.json` via `scripts/generate-rbac-artifacts.mjs`. CI enforces parity via `npm run check:rbac` (including `policy/sod.rego` & `infra/keycloak-realm.json`).
  - **DB & Keycloak Identity Cutover (`T-3.2`):** Applied & rollback-tested `db/migrations/0010_zero_trust_roles.sql` and `0011_rls_rewrite_and_quarantine.sql` in Postgres 16 (removing `super_admin` RLS bypass across all 17 wall tables, suspending quarantined `super_admin`/`tenant_admin` rows, rewriting all RLS policies to `role:*` + DD-7 split). Updated `infra/keycloak-realm.json` (`18` human roles + `org_kind`/`org_id` mappers + `svc-*` clients + `@example.test` dev users) and active `SHIM-01` in `oidc.mjs`/`claims.ts` rejecting un-shimmed `super_admin`/`tenant_admin`.
  - **CAD UI, Capabilities, Masks & W7 Onboarding (`T-3.3`):** Migrated `capabilities.mjs`, `masks.mjs`, `cad-routes.mjs`, `src/ui/src/cad/*`, implemented W7 (`compliance_admin` invite -> `clinical_lead` KMPDC attestation -> `platform_operator` dual-control activation, blocking admin self-attestation `RB-11`), and verified `S5` across all 18 human roles in `wave3-ssot-identity-w7.test.ts`.
- **Working tree note:** Uncommitted pre-existing `Docs/` reorganization + `src/extension.rar` on `rbac/zero-trust-roles` — kept untouched.
- **Deployment context (confirmed):** Local dev/CI only (no live pilot DB, no production Keycloak users or consent rows yet).

---

## Next Three Actions

1. **Wave 4 `T-4.1` (Enclaves & Commercial Veto — `RB-07`, `DD-3`, `DD-8`):** Move T4/T5 enclave analytics computation strictly server-side (reject caller-supplied `cohort_records`, separate `role:retailer_enclave_consumer`, `role:insurer_enclave_consumer`, `role:cpg_brand_sponsor`, add `role:clinical_lead` veto & dual-reviewer `HIGH_CONFIDENCE` catalogue flow).
2. **Wave 4 `T-4.2` (Postgres Persistence, Care Timelogs & Safety Events — `RB-13`, `P-16`):** Add `dbmate` migration `0012_enclave_breakglass_quorum_persistence.sql`, persist `revoked_jtis`, `dsr_requests`, `care_timelog` (staff/realtime_ts/channel/minutes), break-glass grants, and key ceremonies into Postgres.
3. **Wave 4 `T-4.3` (Break-Glass, 2-of-3 Quorum `K_ret`/`K_pay` Split & ADR-017 — `RB-09`, `DD-4`):** Split HMAC/Ed25519 partitions, enforce 2-of-3 custodian quorum (`iam.enforce_quorum()`), implement `/bff/admin/break-glass` (<= 4h read-only + 2nd approver + post-review), write `Docs/adr/017-break-glass-and-quorum-custody.md`.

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
