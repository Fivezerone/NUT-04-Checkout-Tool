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
| *(Template — populated during Wave 2 execution)* | — | — | — | — | — | — |
