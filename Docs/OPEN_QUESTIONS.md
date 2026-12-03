# Open questions

## OQ-001 — Reserved JWT `role` claim migration (blocked)

**Trigger:** Blueprint section 6.1.

The existing `public.custom_access_token_hook` writes `claims.role` in
`supabase/migrations/20261029000000_multi_tenant_core.sql` and again in
`supabase/migrations/20261029050000_rbac_provisioning_lifecycle.sql`.
Existing SQL policies, the provisioning Edge Function, and CAD UI code read
that claim through `auth.jwt() ->> 'role'` or equivalent helpers.

Amendment A1 requires the canonical application-role claim to be `app_role`
because Supabase reserves `role` for selecting the PostgreSQL database role.
The approved target is therefore clear, but a compatibility choice is still
needed before a migration that removes the legacy claim:

1. Should the Phase 2 migration emit both `app_role` and legacy `role` for one
   bounded compatibility release while all consumers move to the claims
   adapter, then remove `role` in a later migration; or
2. Should it remove the application `role` claim immediately, accepting a
   coordinated all-consumer cutover in the same release?

**Recommended:** option 1, with the legacy claim treated as read-only
compatibility data and with all authorization moved immediately to
`app_private.app_role()` / the claims adapter. This avoids an availability
regression while still preventing `role` from being an authorization source.

**Resolution:** Kibet selected option 2 on 1 November 2026. Remove the application
`role` claim in the coordinated Phase 2 cutover. Supabase's database-role claim
is not changed.

**Owner:** Resolved — Staff Engineering implements in Phase 2.

## OQ-002 — Plaintext clinical-style mock fixture data (blocked)

**Trigger:** Blueprint section 6.7.

`scripts/seed-mock-users.mjs` currently stores real-person-style names and
condition values in mock definitions, then writes them into the local
`.mock-credentials.json` file. Examples include full names and condition text
used for patient demo accounts. The source is not verified as synthetic, and
the blueprint forbids plaintext PHI in fixtures, snapshots, and logs.

No Phase 3 mock-seed change will be made until Kibet confirms one of these
paths:

1. The existing values are confirmed fully synthetic; they will be replaced
   with neutral non-identifying fixture labels and condition-free test data
   before adding the DHA, ODPC, and commercial partner mocks; or
2. The fixture must be removed from the repository and regenerated from an
   approved de-identified local-only specification.

**Recommended:** option 1. Replace all current fixture names with neutral IDs,
remove condition fields and condition-labelled keys, preserve only the role,
tenant, and synthetic credential data needed by the test suite, and add the
three required `.test` accounts.

**Resolution:** Kibet selected option 1 on 1 November 2026. Replace every
real-person-style mock name with a neutral fixture ID, remove condition fields
and condition-labelled keys, retain only the role, tenant and synthetic
credentials needed by tests, and add the DHA, ODPC and commercial stakeholder
`.test` accounts.

**Owner:** Resolved — Staff Engineering implements in Phase 3.

---

## Clinical Data Pipeline, Analytics & Compliance Governance Gates (Spec §6.3 Decisions 1–8)

Tracked against [NutriScore Platform — Clinical Data Pipeline, Analytics Engine & Compliance Architecture Strategy (v1.0, 11 Nov 2026)](Drafts/NutriScore%20Platform%20%E2%80%94%20Clinical%20Data%20Pipeline,%20Analytics%20Engine%20%26%20Compliance%20Arch.md) and enforced as release gates in `compliance/launch.json`.

### OQ-003 (Spec Decision #1) — Hosting Provider and HSM vs. Cloud KMS (Resolved)

- **Trigger:** Spec §6.3 #1, §5.5, §1.2 (Needed before P0 key ceremony).
- **Owner:** CTO.
- **Resolution (1 Dec 2026):** Self-hosted Kenyan infrastructure using **PostgreSQL 16 + Docker/Kubernetes**. Signing and envelope key operations use **HashiCorp Vault Transit / SoftHSMv2** in Docker development/CI and **Kenya-hosted HSM (PKCS#11)** in production, with 2-of-3 Shamir key-rotation quorum across separate HSM partitions (Zone 1 clinical vs. Zone 2 retail/payer split keys). Zero identified or pseudonymous egress to foreign cloud KMS/SaaS.

### OQ-004 (Spec Decision #2) — Controller and Processor Allocation per Customer (Open — Blocking P1/First Contract)

- **Trigger:** Spec §5.2, §6.3 #2, KDPA 2019 s. 30/44, ODPC Guidance Notes (8 Sept 2026).
- **Owner:** General Counsel.
- **Needed by:** Before first hospital, insurer, or retailer pilot contract signature.
- **Blocking Requirement:** Formal DPA/BAA templates defining Hospital (Controller for clinical care & C2 telemetry), NutriScore Technologies Ltd (Processor / Independent Controller for C4 aggregates & T4/T5 outputs), Insurer (Controller for C3 member-level data), and Retailer (independent loyalty/order Controller with zero join access).

### OQ-005 (Spec Decision #3) — Expert Determination Statistician / Firm (Open — Blocking P4 Insurer Release)

- **Trigger:** Spec §4.5, §5.3, §6.3 #3, HIPAA 45 CFR 164.514(b).
- **Owner:** Privacy Lead.
- **Needed by:** Before first T4 Insurer (`enclave_t4`) release.
- **Blocking Requirement:** Engagement and written Expert Determination certification documenting that re-identification risk on T4 longitudinal cohort outputs is very small (`<= threshold`), re-evaluated whenever cohort definitions or data sources change.

### OQ-006 (Spec Decision #4) — Clinical Sign-Off of Guideline Library v1 (Open — Blocking P1 Exit)

- **Trigger:** Spec §1.2, §6.3 #4, Principle P2.
- **Owner:** Clinical Lead.
- **Needed by:** End of Phase P1.
- **Blocking Requirement:** Signed clinical-lead approval of `gl1` default rules (Hypertension `<= 2,000 mg/day` & `<= 1,500 mg/day` strict option; Type 2 Diabetes `< 10%` energy free sugars & `>= 25 g/day` fibre; Obesity `< 10%` saturated fat & NOVA group 4 cap; CKD clinician-only with no default) and medication-interaction prompts (ACEi/ARB/K-sparing -> K+; warfarin -> vitamin K; insulin/sulfonylureas -> carb timing).

### OQ-007 (Spec Decision #5) — Default Block Mode: Confirm-and-Override vs. Hide (Resolved)

- **Trigger:** Spec §6.3 #5, §6.4, Principle P1/P2.
- **Owner:** Clinical Lead & Product.
- **Resolution (1 Dec 2026):** Default `block_mode = 'confirm'` (confirm-and-override dialog with fixed `override_code` and `reason_class` `clinical_soft` or `confidence_low`), reserving hard blocking (`safety_hard`) strictly for declared allergens/exclusions. Silent hiding of items on retailer pages is disabled by default.

### OQ-008 (Spec Decision #6) — Retailer SDK vs. Page Adapters per Retailer (Open — Blocking Pilot Partner Signature)

- **Trigger:** Spec §1.3, §6.3 #6, ADR-013.
- **Owner:** CTO & VP BD.
- **Needed by:** Before pilot partner signature (`naivas`, `carrefour_ke`, `quickmart`).
- **Blocking Requirement:** Per-retailer technical integration decision (signed selector manifest MV3 page adapter vs. formal retailer catalog/cart SDK) and live canary SLA agreement (`> 2%` selector failure alert).

### OQ-009 (Spec Decision #7) — US Tenant Support under HIPAA in 2027 (Open — Blocking US Expansion)

- **Trigger:** Spec §0.4, §5.5, §6.3 #7, HIPAA Security Rule.
- **Owner:** CEO.
- **Needed by:** Q1 2027.
- **Blocking Requirement:** Formal go/no-go decision on provisioning an isolated US-region tenant enclave under BAA with zero co-mingling with Kenyan health data and annual HIPAA security risk analysis.

### OQ-010 (Spec Decision #8) — Quasi-Identifier List and Acceptable Re-Identification Risk Threshold (Open — Blocking P4 Insurer Release)

- **Trigger:** Spec §5.3, §6.3 #8, Acceptance Test `T-09`.
- **Owner:** Privacy Lead & Statistician.
- **Needed by:** Before first T4 Insurer (`enclave_t4`) release.
- **Blocking Requirement:** Formal sign-off on quasi-identifiers (`age_band`, `sex`, `county`, `cohort`, `enrolment_month`), l-diversity bounds, linkage-attack simulation parameters, and final risk threshold (engineering target `<= 0.09`).


