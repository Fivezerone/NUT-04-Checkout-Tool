# ADR-016: Unified OPA Policy Enforcement Point (PEP), Shadow-to-Enforce Cutover & Edge Token Binding

- **Status:** Accepted (Wave 2 — Implemented 2026-12-10)
- **Deciders:** Project Lead, Security & Privacy Lead, Clinical Lead
- **Related Findings:** `RB-01`, `RB-04`, `RB-05`, `RB-10`, `RB-15`
- **Related Decisions:** `DD-9`, `DD-11`

---

## Context

Prior to Wave 2, authorization decisions in `services/api` were scattered across conflicting route-level `requireActor({ roles })` lists (`services/api/src/routes/cad-routes.mjs`), a coarse resource-only matrix (`ROLE_ALLOW_MATRIX` in `services/api/src/bff/pdp.mjs`), bare role conditionals in `services/api/src/server.mjs`, and dead TypeScript helpers (`src/shared/authz.ts`, `rbac.ts`). Moreover, `POST /bff/edge/profile-token` minted Dietary Profile Tokens before any authentication check (`RB-01`), and `audit.ledger` hashes excluded policy attestation fields (`RB-10`).

---

## Decision

1. **Single Authoritative Policy Engine (`OPA 1.4.2`) & Unified PEP Middleware (`services/api/src/bff/policy-middleware.mjs`):**
   - Deployed `openpolicyagent/opa:1.4.2` in `compose.yaml` (`policy/` mounted read-only) and embedded OPA `v1.4.2` directly inside `docker/toolchain.Dockerfile` so `opa check policy/` and `opa test policy/` (60 tests) run hermetically in CI (`npm run check:opa`).
   - All HTTP routes in `server.mjs`, `/bff/*` (`router.mjs`), and `/v1/*` (`cad-routes.mjs`) invoke `enforce()` / `enforcePdpWithAudit()`, except explicitly reviewed public/self-session endpoints annotated with `@public-route` (verified 100% by `npm run check:routes`).
   - **T0 Fail-Closed Auditing (`P-17`, `RB-10`):** Reads of T0 clinical resources (`identity_vault`, `clinical_profile`, `outcome_record`, `care_timelog`, `hospital_digest`, etc.) always fail closed with `500 AUDIT_UNAVAILABLE` if `appendCadAudit()` fails. Every `hash_version: 2` entry cryptographically commits `policy_decision`, `policy_ver`, `policy_rule`, and `purpose` into `computeCadAuditRowHash()` without altering legacy `hash_version: 1` rows.

2. **Safe Expand-Shadow-Enforce Cutover (`SHIM-02`):**
   - Route groups (`AUTH`, `CONSENT`, `CLINICAL`, `EXCHANGE`, `ADMIN`, `ENCLAVE`) are controlled independently by `OPA_ENFORCE_<GROUP>` (`shadow` | `enforce`, default `shadow` during Wave 2–3 migration).
   - **Shadow Mode:** Executes legacy evaluators while evaluating OPA 1.4.2 in parallel (mapping the 5 legacy 1:1 slugs via `LEGACY_TO_CANONICAL_FOR_SHADOW` while leaving `super_admin` and `tenant_admin` unmapped to surface `RB-05`/`RB-08` diffs in `L11 shadow-diff.md`).
   - **Promotion Criterion:** A route group moves from `shadow` to `enforce` only after sustained test & verification runs with **zero unexplained diffs** in L11.
   - **Enforce Mode Fail-Closed (`N8`):** Never falls back to legacy allow matrices; unreachable/missing OPA returns `403 PDP_UNAVAILABLE` and records a `policy_decision: 'deny'` audit entry.
   - **Instant Rollback Trigger:** Setting `OPA_ENFORCE_<GROUP>=shadow` (or reverting env config) restores legacy routing per group without touching DB state or DPT cryptographic keys.

3. **Authenticated Edge Token Exchange (`DD-9`, `DD-11`, `RB-01`):**
   - `POST /bff/edge/profile-token` rejects unauthenticated callers (`401`) and accepts **only**:
     - An authenticated `role:patient` OIDC session (matching `patient_uuid`), OR
     - A single-use, atomically consumed `patient_links` code accompanied by a valid RFC 9449 DPoP proof whose JWK thumbprint matches `cnf.jkt`.
   - Enforces statutory `C1` clinical consent (`DD-11`, bound strictly to `patient_uuid`); `C2` telemetry consent remains optional for clinical token issuance.

---

## Consequences

- **Positive:** Eliminates inline route-guard drift, guarantees client-side scoring remains offline (`N1`) while protecting token minting (`N8`), and provides provable shadow->enforce parity telemetry before retiring legacy roles in Wave 3–5.
- **Residual Risk:** `ADMIN` and unmapped `CLINICAL` list endpoints will reject legacy `super_admin` and `tenant_admin` once flipped to `enforce`; Wave 3 (`T-3.2`/`T-3.3`) must pre-provision replacement `role:platform_operator` and split `role:hospital_compliance_admin`/`role:hospital_billing_admin` accounts before `OPA_ENFORCE_ADMIN=enforce` in production.
