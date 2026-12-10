# L13 `overlaps-and-docs.md` — Blueprint Overlap Register & Documentation Update Plan

## 1. Blueprint Overlap Register

| Existing Document | Overlapping Topic | Where RBAC Blueprint Supersedes | Action Needed |
|---|---|---|---|
| `docs/architecture/specs/*` (§5.4 & Auth sections) | Role list (7 roles), token issuance ("C1 **and** C2" vs "C2 optional on line 773"), admin/auditor privileges | Superseded by 18 human + `svc:*` role model, ABAC `P-01`..`P-19`, DD-1..DD-11; **Architecture §5.4 C2 text reconciled per DD-11** (C1 required, C2 optional controlling `telemetry_enabled`). | Edit Architecture §5.4 text (`docs/architecture/specs/`) in Wave 1/5 to align with DD-11 & link `ADR-015`/`ADR-016`. |
| `docs/architecture/NUT04_Architectural_Audit_Blueprint.md` | Section 1.3 (`shared/authz.ts`, `shared/rbac.ts`), Section 3.5 (7-role BFF auth & `tenant_admin`/`super_admin`), client entitlement refs | Superseded on server/BFF access control by OPA `policy/*.rego`, PEP `policy-middleware.mjs`, SSOT registry, and W7 provisioning. Scoring/adapter/telemetry pillars remain authoritative. | Add supersession banner referencing `role-access-boundary-blueprint.md` and `ADR-015`..`018`. |
| `docs/architecture/system-overview.md` | Role topology, CAD identity flows, zone DB roles | Update role diagrams/tables from 7 legacy roles to Domain A/B/Service + OPA PEP sidecar & enclave boundaries. | Update in Wave 5. |
| `docs/architecture/data-flow.md` | Consent taxonomy, DPT issuance proof, audit event flow | Update `C1`–`C4` names (`payer_sharing`), DD-9 proofs, `policy-middleware` audit hook (`policy_ver`, `policy_rule`). | Update in Wave 5. |
| `docs/architecture/Local Development Portability & Production Alignment.md` | References legacy Supabase CLI / `SUPABASE_URL` model | Already superseded by `ADR-001` (decommission Supabase); note historical status banner so no agent follows stale Supabase sections. | Add historical deprecation note in Wave 5. |
| `docs/adr/008-multi-tenant-cad-identity.md` | Documents legacy 7 roles & `super_admin` RLS bypass exception | Superseded on role taxonomy & `super_admin` bypass (`RB-08`) by `ADR-015` and `ADR-017`. Multi-tenant `tenant_id` wall principle preserved. | Add `Superseded in part by ADR-015 & ADR-017` note + link. |
| `docs/operations/environment-runbook.md` | Service table (missing OPA), extension permissions (`scripting` -> drop, gateway host -> add), CI test counts (`793+` stale) | Update with `opa` service, synthetic `@example.test` dev creds guide, updated CI counts & `dbmate` migrations. | Update in Wave 5. |
| `AGENTS.md` & `CLAUDE.md` | Test counts (`1,223` / `66` stale vs `1,280+` / `80`), CI check count (`15` vs `25`), new `opa` tooling & role rules | Update counts, add OPA 1.4.2 host-isolation rule (R4), document SSOT registry (`config/rbac/registry.json`), update `ROLE` references. | **Done in Wave 5 (`T-5.4`).** |

---

## 2. Planned ADRs & Operational Docs

| File | Topic | Wave |
|---|---|---|
| `Docs/adr/015-zero-trust-rbac-registry.md` | Single Source of Truth RBAC registry, 18 human + `svc:*` roles, SoD conflicts, DD-1..DD-3, DD-5..DD-8 | **Done (Wave 0/3)** |
| `Docs/adr/016-opa-pep-and-edge-auth.md` | Pin OPA `1.4.2` sidecar, PEP fail-closed middleware, `audit.ledger` `hash_version` v2, DD-9, DD-10, DD-11, I5 consent semantics | **Done (Wave 2)** |
| `Docs/adr/017-break-glass-and-quorum-custody.md` | W3 2-of-3 custodian key ceremony (`K_ret`/`K_pay`), W5 break-glass (`<=4h`, `<=24h` review), `super_admin` retirement (`RB-08`) | **Done (Wave 4)** |
| `Docs/adr/018-manifest-lock-and-zone-isolation.md` | Manifest permission lock resolution (`sidePanel`, drop `scripting`, gateway host), per-zone DB roles, residency & network policies, paid-tier removal | **Done (Wave 5)** |
| `Docs/operations/BREAK_GLASS_AND_KEY_CEREMONY_RUNBOOK.md` & `Docs/operations/rollback-procedures.md` | Step-by-step W3 ceremony, W5 break-glass, OPA shadow rollback, `dbmate` rollback, `check:rls` verification | **Done (Waves 4–5)** |
