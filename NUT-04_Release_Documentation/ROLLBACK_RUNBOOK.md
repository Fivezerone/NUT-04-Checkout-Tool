# Rollback & Disaster Recovery Runbook

Operational recovery procedures for the **NutriScore Kenya Digital Health Platform (`NUT-04`)**.

This runbook defines exact triage steps, rollback procedures, and blast containment strategies for infrastructure, database, extension, and mobile regressions.

---

## Contents

1. [Component Rollback Matrix](#1-component-rollback-matrix)
2. [Incident Severity & Trigger Criteria](#2-incident-severity--trigger-criteria)
3. [Emergency Mitigation Workflow](#3-emergency-mitigation-workflow)
4. [Step-by-Step Rollback Procedures](#4-step-by-step-rollback-procedures)
   - [4.1 Chrome Extension Rollback](#41-chrome-extension-rollback)
   - [4.2 Backend Docker Microservices Rollback](#42-backend-docker-microservices-rollback)
   - [4.3 Database Schema Migration Rollback (`dbmate`)](#43-database-schema-migration-rollback-dbmate)
   - [4.4 Keycloak OIDC Realm Rollback](#44-keycloak-oidc-realm-rollback)
   - [4.5 Android Mobile Application Rollback](#45-android-mobile-application-rollback)
5. [Post-Rollback Verification & Data Integrity](#5-post-rollback-verification--data-integrity)
6. [Escalation & Incident Roles](#6-escalation--incident-roles)

---

## 1. Component Rollback Matrix

| Subsystem | Can It Be Rolled Back? | Mechanism | Estimated Time | Primary Risk / Hazard |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome Extension** | No direct rollback in Chrome Web Store. | Rebuild previous Git tag, bump patch version, upload expedited release. | Chrome store review cycle (12–48h). | IndexedDB schema version cannot be downgraded without clearing client storage. |
| **Backend Microservices** | Yes. | `docker compose down`, pull previous image/commit, `docker compose up -d`. | < 3 minutes. | In-flight telemetry events during container restart window. |
| **Database Schema** | Yes, if rollback script is non-destructive. | Execute matching `.rollback.sql` via `dbmate down`. | < 5 minutes. | Cannot drop columns containing patient or clinical records (`ADR-005`). |
| **Keycloak Realm** | Yes. | Re-import baseline `infra/keycloak-realm.json`. | < 2 minutes. | Invalidation of active OIDC refresh tokens; users must re-authenticate. |
| **Gateway Routing** | Yes. | Revert `infra/caddy/Caddyfile` and run `caddy reload`. | < 10 seconds. | Temporary routing 404/502 errors if misconfigured. |
| **Android Application** | In Play Store: Halt rollout. | Halt staged rollout in Play Console; roll back to previous stable release track. | Immediate for halt; store cycle for new APK. | Database migrations in Room ORM require fallback to destructive migration if schema version lowered. |

---

## 2. Incident Severity & Trigger Criteria

| Severity Level | Definition | Example Scenarios | Target MTTR |
| :--- | :--- | :--- | :--- |
| **SEV-1 (Critical)** | Core clinical safety compromise, patient data leakage, or total system outage. | Medical condition strings leaking in network tokens; fail-open swap recommending dangerous allergens; complete Caddy gateway outage. | < 30 minutes |
| **SEV-2 (High)** | Major functional failure affecting primary user flows without patient safety risk. | Injected badges failing on Naivas or Carrefour; Keycloak token issuance rejecting valid users; Telemetry batch endpoint returning 500. | < 2 hours |
| **SEV-3 (Medium)** | Non-blocking defect, cosmetic styling issues, or isolated reporting failures. | Grade C badge contrast failing WCAG AA; CAD table sorting defect; background cache eviction delayed. | < 24 hours |

---

## 3. Emergency Mitigation Workflow

```mermaid
flowchart TD
    Detect["Incident Detected (Monitoring Alert / Bug Report)"]
    Triage{"Determine Blast Radius & Severity"}
    SEV1["SEV-1: Clinical / Safety Hazard"]
    SEV2["SEV-2: Service Outage"]
    SEV3["SEV-3: Non-Blocking Bug"]

    Detect --> Triage
    Triage -->|Safety / Data Breach| SEV1
    Triage -->|Service Down| SEV2
    Triage -->|Minor Defect| SEV3

    SEV1 --> KillSwitch["Activate Retailer Adapter Kill Switch<br/>(specs/*.json: killSwitch = true)"]
    SEV1 --> RollbackDB["Roll Back Migration / Container"]

    SEV2 --> RevertService["Revert Docker Container Image or Git Commit"]
    SEV3 --> PatchForward["Draft Bugfix Branch (Trunk Workflow)"]
```

---

## 4. Step-by-Step Rollback Procedures

### 4.1 Chrome Extension Rollback

Because the Chrome Web Store does not allow rolling back to a lower version number, recovery requires an emergency expedited patch:

1. Identify the last verified stable release tag:
   ```bash
   git tag --list "v*"
   ```
2. Checkout the release tag into a hotfix branch:
   ```bash
   git checkout tags/v1.1.0 -b hotfix/emergency-rollback
   ```
3. Bump the patch version in `src/extension/manifest.json` (e.g., from `1.1.0` to `1.1.1`).
4. Rebuild the extension package inside the Docker toolchain:
   ```powershell
   .\bin\nut.ps1 build
   ```
5. Zip the `./dist/extension` directory and upload to the Chrome Web Store Developer Dashboard as an expedited emergency update.
6. **Immediate Client-Side Mitigation:** If the defect causes retail page crashes, trigger the adapter kill-switch via signed remote feature flags (`flags.js`), disabling badge injection remotely without waiting for the store review.

### 4.2 Backend Docker Microservices Rollback

If a newly deployed Node.js API container or Caddy configuration causes service failures:

1. SSH into the production host.
2. Navigate to the repository root:
   ```bash
   cd /opt/nutriscore/checkout-tool
   ```
3. Revert to the previous stable Git commit:
   ```bash
   git checkout <PREVIOUS_STABLE_COMMIT_SHA>
   ```
4. Rebuild and restart the container services gracefully:
   ```bash
   docker compose down
   docker compose up -d --build
   ```
5. Verify container health:
   ```bash
   docker compose ps
   curl -f http://localhost:8080/health
   ```

### 4.3 Database Schema Migration Rollback (`dbmate`)

If a database migration introduces breaking schema changes or violates RLS policies:

1. Check current migration status:
   ```powershell
   .\bin\nut.ps1 dbmate status
   ```
2. Roll back the single most recent migration:
   ```powershell
   .\bin\nut.ps1 dbmate down
   ```
   *Note: This executes the corresponding `db/migrations/YYYYMMDDHHMMSS_name.rollback.sql` script.*
3. Verify that the schema rolled back cleanly without orphaned constraints:
   ```bash
   docker compose exec db psql -U postgres -d nutriscore -c "\dn"
   ```
4. If a rollback would cause clinical data loss, do **NOT** run `dbmate down`. Instead, write a forward-only compensating migration (`YYYYMMDDHHMMSS_compensate_name.sql`).

### 4.4 Keycloak OIDC Realm Rollback

If Keycloak realm configuration changes break authentication:

1. Re-import the baseline realm JSON inside the Keycloak container:
   ```bash
   docker compose exec keycloak /opt/keycloak/bin/kc.sh import --file /infra/keycloak-realm.json --override true
   ```
2. Restart the Keycloak container:
   ```bash
   docker compose restart keycloak
   ```
3. Test authentication endpoint availability:
   ```bash
   curl -f http://localhost:8080/auth/realms/nutriscore/.well-known/openid-configuration
   ```

### 4.5 Android Mobile Application Rollback

If an update pushed to Google Play exhibits critical crashes:
1. Open the **Google Play Console**.
2. Navigate to **Release > Production**.
3. Under the active rollout, click **Halt Rollout**. This immediately stops distributing the buggy APK to new devices.
4. For users who already received the update, prepare an emergency hotfix:
   - Revert code in `android/` to the prior release tag.
   - Increment `versionCode` by 1 in `android/app/build.gradle.kts`.
   - Build a release bundle: `docker compose exec toolchain ./gradlew -p android :app:bundleRelease`.
   - Upload the new bundle to the Play Console and request an expedited review.

---

## 5. Post-Rollback Verification & Data Integrity

Following any rollback execution, run the following verification checklist before closing the incident:

- [ ] Ingress gateway responds with HTTP 200: `curl -I http://localhost:8080/health`.
- [ ] PostgREST endpoints return valid JSON: `curl http://localhost:8080/api/catalog_products?limit=1`.
- [ ] Keycloak discovery document is accessible and valid.
- [ ] Database audit ledger hash chain is verified:
  ```powershell
  .\bin\nut.ps1 verify:audit
  ```
- [ ] All 15 CI quality gates pass on the rollback commit:
  ```powershell
  .\bin\nut.ps1 ci
  ```

---

## 6. Escalation & Incident Roles

| Role | Responsibility | Primary Contact |
| :--- | :--- | :--- |
| **Incident Commander** | Coordinates overall triage, approves rollbacks, and manages communication. | Technical Lead / Project Lead |
| **Database Administrator** | Executes migration rollbacks and verifies RLS / audit chain integrity. | Infrastructure Lead |
| **Security Officer** | Validates patient data containment and DPA compliance during breaches. | Clinical Compliance Officer |
