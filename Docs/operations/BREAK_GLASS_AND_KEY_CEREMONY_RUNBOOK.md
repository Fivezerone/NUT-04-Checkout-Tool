# Runbook: Break-Glass Access & HSM Key Ceremony Operations

> **Audience:** `role:hospital_compliance_admin`, `role:security_privacy_lead`, `role:platform_operator`, `role:key_custodian`, `role:writing_clinician`  
> **Mandate:** Execute administrative verification strictly through documented APIs and containerized tooling (`AGENTS.md` Rule R4).

---

## 1. Break-Glass Emergency Read-Only Access (`DD-4`)

### Constraints (Enforced in API + PostgreSQL + OPA)

- **Maximum Duration:** `4 hours` (`ttl_seconds <= 14400`).
- **Four-Eyes Approval:** Requester cannot approve their own grant (`FOUR_EYES_VIOLATION`).
- **Read-Only Scope (`P-18`):** Active break-glass grants permit `read` only; any profile sign, limit edit, or cosign returns `403 P18_BREAK_GLASS_READ_ONLY`.
- **Automatic Alerting:** Request creation immediately appends `ALERT_DPO_AND_COMPLIANCE_ADMIN` to `audit.ledger`.
- **Mandatory Post-Review:** Review must complete within `24 hours` (`review_due_at`).

### Operational Procedure

1. Clinician submits justification and patient reference (`<= 14400` seconds) via `POST /bff/admin/break-glass/request`.
2. Compliance Admin / Clinical Lead / Security & Privacy Lead verifies emergency need and calls `POST /bff/admin/break-glass/:grantId/approve`.
3. Within 24 hours of expiry, `role:hospital_compliance_admin` or `role:security_privacy_lead` inspects the audit trail and closes the grant via `POST /bff/admin/break-glass/:grantId/review`.

---

## 2. Partitioned HSM Key Rotation Ceremony (`RB-09`)

### Partitions & Quorum Seats

- **Partitions:** `K_ret` (Shopper/Retail DPT signing) and `K_pay` (Payer/Insurer separation). Master secrets MUST be distinct (`KEY_PARTITION_COLLISION` fails boot otherwise).
- **Quorum Rule:** Minimum **2-of-3 distinct custodian accounts** holding distinct statutory seats (`security_privacy_lead`, `clinical_lead`, `hospital_dpo_custodian`).

### Ceremony Procedure

1. **Open Ceremony (`role:platform_operator`):**
   `POST /bff/admin/key-ceremonies` with `{ "partition": "K_ret", "epoch": "2026-W50", "next_kid": "dpt-ret-2026-50" }`.
2. **Collect 2-of-3 Approvals (`role:key_custodian`):**
   Two distinct custodians authenticate (ACR >= 2 MFA) and call `POST /bff/admin/key-ceremonies/:ceremonyId/approve` with their designated `seat`.
3. **Complete Rotation (`role:platform_operator`):**
   Call `POST /bff/admin/key-ceremonies/:ceremonyId/complete`. PostgreSQL trigger `iam.enforce_quorum()` and `HsmSigner.rotatePartitionedKey()` verify >= 2 distinct custodians and seats before activating the new `kid`.
4. **Verify Publication:**
   Confirm new key appears on `GET /bff/edge/keys` alongside persisted `revoked_jtis`.
