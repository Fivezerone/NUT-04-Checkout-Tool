# L15 `browser-matrix.md` — Phase B 18-Role Browser Verification Matrix (§6)

> Populated during Group C browser walkthrough (`https://localhost:8443/cad/`) and verified by Playwright specs in `e2e/`.\
> Evidence files stored under `Docs/rbac-migration/browser-evidence/` with all secrets, session cookies, and tokens redacted.

| Canonical Role (`app_role`) | Synthetic User (`@example.test`) | MFA Expected / Observed | Landing & Visible Nav vs SSOT (`registry.json`) | Allowed Actions Verified | Forbidden Attempts Denied (`403`/`401`, zero field leakage) | Session / Logout Replay Dead? | Evidence Link | Status |
|---|---|---|---|---|---|---|---|---|
| `role:patient` | `patient-dev@example.test` | exempt / pending | pending (`overview, targets, consent, settings`) | pending | pending | pending | pending | `pending` |
| `role:writing_clinician` | `clinician-dev@example.test` | required / pending | pending (`overview, targets, modes, consent, settings`) | pending | pending | pending | pending | `pending` |
| `role:clinical_staff_dietitian` | `dietitian-dev@example.test` | required / pending | pending (`overview, targets, settings`) | pending | pending | pending | pending | `pending` |
| `role:hospital_compliance_admin` | `compliance-admin-dev@example.test` | required / pending | pending (`overview, audit, consent, staff, settings`) | pending | pending | pending | pending | `pending` |
| `role:hospital_billing_admin` | `billing-admin-dev@example.test` | required / pending | pending (`overview, billing, settings`) | pending | pending | pending | pending | `pending` |
| `role:insurer_enclave_consumer` | `insurer-dev@example.test` | required / pending | pending (`overview, outcomes, settings`) | pending | pending | pending | pending | `pending` |
| `role:retailer_enclave_consumer` | `retailer-dev@example.test` | required / pending | pending (`overview, retailer-insights, settings`) | pending | pending | pending | pending | `pending` |
| `role:cpg_brand_sponsor` | `cpg-sponsor-dev@example.test` | required / pending | pending (`overview, sponsor-slots, settings`) | pending | pending | pending | pending | `pending` |
| `role:independent_evaluator` | `evaluator-dev@example.test` | required / pending | pending (`overview, evaluation, audit, settings`) | pending | pending | pending | pending | `pending` |
| `role:safety_ethics_board_member` | `ethics-board-dev@example.test` | required / pending | pending (`overview, safety, settings`) | pending | pending | pending | pending | `pending` |
| `role:cto` | `cto-dev@example.test` | required / pending | pending (`overview, system-health, settings`) | pending | pending | pending | pending | `pending` |
| `role:lead_data_scientist` | `data-scientist-dev@example.test` | required / pending | pending (`overview, enclaves, evaluation, settings`) | pending | pending | pending | pending | `pending` |
| `role:clinical_lead` | `clinical-lead-dev@example.test` | required / pending | pending (`overview, modes, staff, safety, settings`) | pending | pending | pending | pending | `pending` |
| `role:catalogue_reviewer` | `catalogue-reviewer-dev@example.test` | required / pending | pending (`overview, catalogue-review, settings`) | pending | pending | pending | pending | `pending` |
| `role:security_privacy_lead` | `security-lead-dev@example.test` | required / pending | pending (`overview, audit, consent, settings`) | pending | pending | pending | pending | `pending` |
| `role:platform_operator` | `platform-operator-dev@example.test` | required / pending | pending (`overview, tenants, staff, system-health, audit, settings`) | pending | pending | pending | pending | `pending` |
| `role:key_custodian` | `key-custodian-dev@example.test` (+ seats 2 & 3) | required / pending | pending (`overview, key-ceremony, settings`) | pending | pending | pending | pending | `pending` |
| `role:general_counsel` | `general-counsel-dev@example.test` | required / pending | pending (`overview, consent, audit, settings`) | pending | pending | pending | pending | `pending` |
