# L11 `shadow-diff.md` — OPA Shadow vs Legacy PDP Decision Diff Log

> **Usage (Wave 2):** When `OPA_ENFORCE_<GROUP>=shadow`, `policy-middleware.mjs` runs **both** the legacy handler/guard and OPA `authz.rego` (`data.nutriscore.authz.result`), executes the legacy outcome, and records every divergence below.

## Promotion Criteria (Shadow -> Enforce per Route Group)

A route group (`AUTH`, `CLINICAL`, `CONSENT`, `ADMIN`, `ENCLAVE`, `EXCHANGE`, `V1_LEGACY`) advances from `shadow` to `enforce` **only when ALL hold**:
1. Zero unexpected false denies for every golden-master characterization test and `S1`–`S10` smoke scenario (`>= 50` requests exercised per route group across CI + E2E).
2. Every `legacy=ALLOW / opa=DENY` divergence is explicitly mapped to a confirmed finding (`RB-01`…`RB-20`) in `L1`.
3. `OPA_URL` reachability failure path tested to fail closed (`503 PolicyEngineUnavailable` + deny audit row).

## Recorded Divergences

| Date / Commit | Route Group | Endpoint & Action | Legacy Decision | OPA Decision & Rule | Expected Finding? | Resolution / Status |
|---|---|---|---|---|---|---|
| 2026-12-10 (`T-2.2`) | `CONSENT` | `/bff/consent/grant` (`role:patient`, C1/C2/C3/C4) | `allow` | `allow` (**0 diffs**) | — | Promoted / verified in `enforce` suite (`wave2-audit-and-pep.test.ts`) |
| 2026-12-10 (`T-2.2`) | `CLINICAL` | `/bff/clinical/profile/compile` (`writing_clinician`, `lic_ok=true`, `acr=2`, `C1`) | `allow` | `allow` (**0 diffs**) | — | Promoted / verified in `enforce` suite (`wave2-audit-and-pep.test.ts`) |
| 2026-12-10 (`T-2.2`) | `EXCHANGE` | `/bff/edge/profile-token` (Patient OIDC / Link+DPoP via `svc:token_exchange`) | `allow` | `allow` (**0 diffs**) | — | Fixed actor mapping to `svc:token_exchange` in `router.mjs`; verified in `enforce` suite |
| 2026-12-10 (`T-2.2`) | `ADMIN` | `/v1/audit/verify` (`compliance_auditor` -> `role:hospital_compliance_admin`) | `allow` | `allow` (**0 diffs**) | — | Promoted / verified in `enforce` suite (`wave2-audit-and-pep.test.ts`) |
| 2026-12-10 (`T-2.2`) | `ADMIN` | `/v1/auth/switch-tenant` (`super_admin` legacy) | `allow` | `deny` (`NO_PERMISSION`) | **Expected (`RB-08`)** | Intentionally rejected under `OPA_ENFORCE_ADMIN=enforce`; replacement `role:platform_operator` requires MFA + second approver (`P10_FOUR_EYES`) |
