# NutriScore Platform — Phased Remediation & Zero-Residue BFF Implementation Plan

> **Audit Companion:** [audit_verification_matrix.md](file:///C:/Users/USER/.gemini/antigravity/brain/f95d663b-1287-4920-be46-1f610e13d313/audit_verification_matrix.md) (8 `IMPLEMENTED`, 41 `PARTIAL`, 45 `MISSING`, 1 `UNVERIFIED` across 95 audited requirements)  
> **Specification Baseline:** [Clinical Data Pipeline, Analytics Engine & Compliance Architecture Strategy (v1.0, 11 Nov 2026)](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/Docs/Drafts/NutriScore%20Platform%20%E2%80%94%20Clinical%20Data%20Pipeline,%20Analytics%20Engine%20%26%20Compliance%20Arch.md)  
> **Repository Guardrails:** [AGENTS.md](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/AGENTS.md)

---

## Goal Description

Close every `PARTIAL`, `MISSING`, and `UNVERIFIED` gap identified in the implementation audit across Trust Zones `1`–`4`, Clinical Ingestion (`CIA`), Profile Compiler & Zone 2 Token Exchange, MV3 Retail Edge (`RDA`/`NME`), Bronze/Silver/Gold data pipelines, Adherence & Variance (`AS`/`VS`/BHI), Dynamic Adaptation, Segmentation/ML/Recommender, Privacy/Consent/Audit/Residency, and Acceptance Tests `T-01`–`T-15`. Simultaneously replace the current in-memory API layer ([store.mjs](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/services/api/src/store.mjs)) with a PostgreSQL-backed, **Zero-Residue Backend-for-Frontend (BFF)** architecture delivering schema-conformant, lossless payloads to each client surface.

### Resolved Architectural Decisions (via Design Alignment)

1. **Data Pipeline & Residency Runtime:** Self-hosted **Kenyan PostgreSQL 16 + dbt-postgres/SQL + containerized Python/Node workers** inside Docker Compose / Kubernetes (`AGENTS.md` Rules 1 & 3, Spec §5.5 Kenyan residency). No identified or pseudonymous data egresses to foreign SaaS or cloud warehouses.
2. **Token Unification, Conservative Banding & HSM/KMS:** Unify on **`ns-profile+jwt` (`EdDSA` Ed25519)** with **30-day prescription TTL** + short-lived refreshable session/DPoP binding; fix upward `_max` rounding in [dpt.ts](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/shared/dpt.ts) to enforce conservative banding (`AGENTS.md` Rule 4); encrypt on-device tokens with non-extractable WebCrypto `AES-GCM`; back signing keys with **HashiCorp Vault Transit / SoftHSMv2** in Docker dev and **Kenya HSM PKCS#11** in production.
3. **Zero-Residue BFF Topology, PDP & Default Enforcement UX:** Deploy four isolated BFF route namespaces (`/bff/edge/*`, `/bff/clinical/*`, `/bff/consent/*`, `/bff/enclave/*`) gated by **OPA/Cedar PDP** + [authz.ts](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/shared/authz.ts); serve React/Preact + Vite stakeholder portals; set default **`block_mode = 'confirm'`** (confirm-and-override dialog; hard block reserved strictly for declared allergens per Spec §6.4); **exclude** external LLM/Gemini chat APIs to preserve §5.5 residency.
4. **Phasing Scope & Normalisation Constants:** Deliver unified **P0–P4** roadmap (with `P0`–`P2` Gate-0 pilot-blocking and `P3`–`P4` staged behind shadow mode & Expert Determination), and align conversion factors strictly to Spec §2.5 (`kcal = kJ * 0.2390`, `sodium_mg = salt_g * 393.4`).

---

## Profiling Evidence (`data-autocleaning` Compliance)

- [x] **Dataplex Data Profile Job ID:** `N/A — Ineligible Source (Self-Hosted Kenyan PostgreSQL 16)`
- [x] **Profile Result Summary:** Per Decision 1 and Spec §5.5, all Bronze, Silver, and Gold data lives exclusively inside Kenyan-hosted PostgreSQL 16 (no BigQuery or GCS sources). Therefore, GCP Dataplex profiling is skipped, and the `data-autocleaning` quality-review protocol is implemented natively via:
  1. SQL/dbt-postgres pre-transform profiling queries (`NULL` rate, distinct cardinality, Atwater discrepancy `> 15%`, unit-conversion failures, MAD outlier counts) on `bronze.*` and `silver.*` tables.
  2. The **7 automated Data Quality Gates** (Spec §2.8) blocking `silver -> gold` promotion whenever schema conformance `< 99.5%`, consent linkage `< 100%`, post-dedup duplicates `>= 1%`, P95 lateness `>= 24 h`, catalogue completeness `< 80%`, unit failures `>= 0.5%`, or lineage `< 100%`.

---

## User Review Required

> [!IMPORTANT]
> **Breaking Schema & Constant Alignments:**
> 1. `src/ui/src/app/lib/db/grading.ts`, `src/extension/engine/kernel.js`, and `src/shared/target-sync.ts` currently use `1 / 4.184` for kJ-to-kcal and `400` mg/g for salt-to-sodium. Switching to Spec §2.5 (`0.2390` and `393.4`) shifts edge-case sodium values by `1.65%` and requires regenerating `src/extension/db.js` and updating unit test tolerances where `400` was asserted.
> 2. `src/shared/dpt.ts` currently rounds `_max` bounds **upward** (`bandValue`), which violates `AGENTS.md` Rule 4 ("a 500mg ceiling must never become 600mg"). Conservative banding rounds `_max` **down** (or preserves exact value) and `_min` **up**.
> 3. `public.commercial_category_aggregates` in `0005_cad_clinical_and_tenant_tables.sql` and `store.mjs` currently enforce `k >= 5` (min `3`). Updating to Spec §4.5 (`k >= 20` shoppers AND `>= 10` orders) will suppress small dev cohorts until synthetic/pilot thresholds are met.
> 4. `.github/workflows/ci-cd.yml` still contains legacy `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` placeholders and SendGrid US alert steps that violate `AGENTS.md` Rule 3 and Spec §5.5; these will be removed.

---

## Open Questions (Governance Gates — Spec §6.3)

These non-code legal/clinical decisions remain external gates before production cutover and are tracked in [compliance/launch.json](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/compliance/launch.json):

> [!WARNING]
> - **Decision #2 (Controller/Processor Allocation):** Legal counsel sign-off on hospital/platform/insurer/retailer DPA & BAA allocation before first live hospital contract.
> - **Decision #3 & #8 (Expert Determination & Quasi-Identifier Risk Threshold):** Engagement of qualified statistician to sign off quasi-identifier list (`age_band`, `sex`, `county`, `cohort`, `enrolment_month`) and acceptable risk threshold (`<= 0.09`) prior to first `P4` Insurer (`T4`) release.
> - **Decision #4 (Guideline Library v1 Clinical Sign-Off):** Clinical lead formal approval of `gl1` default rules before `P1` exit.
> - **Decision #6 & #7 (Retailer SDK vs. Adapters & 2027 US HIPAA Tenant):** Commercial/BD confirmation per partner and CEO confirmation for US tenant scope.

---

## Architecture: Zero-Residue Backend-for-Frontend (BFF) & Client State Relay Layer

### Trust-Zone & BFF Boundary Topology

```mermaid
flowchart LR
  subgraph Z3["Zone 3: Retail Edge (Device + KE Gateway)"]
    EXT["MV3 Extension + Encrypted IndexedDB"]
    GW["Telemetry Gateway (/bff/edge/telemetry)"]
  end
  subgraph Z2["Zone 2: Privacy Broker (Kenya)"]
    PDP["OPA / Cedar PDP (Default Deny)"]
    TOK["Token Exchange (/bff/edge/token)"]
    CONS["Consent & DSR BFF (/bff/consent)"]
  end
  subgraph Z1["Zone 1: Clinical (Kenya)"]
    CAD["Clinician CAD + EHR Launch (/bff/clinical)"]
    CIA["Clinical Ingestion (FHIR R4 + Forms)"]
    COMP["Profile Compiler & HSM Signer"]
  end
  subgraph Z4["Zone 4: Isolated Enclaves (Kenya)"]
    T0["T0 Hospital Enclave (/bff/clinical/digest)"]
    T4["T4 Insurer Enclave (/bff/enclave/payer)"]
    T5["T5 Retail Enclave (/bff/enclave/retail)"]
  end

  EXT -->|"DPoP + ns-profile+jwt"| GW
  EXT -->|"Token / Revocation / Manifests"| TOK
  COMP -->|"Signed Dietary_Profile_Token (no PII/Dx)"| TOK
  CIA --> COMP
  CAD --> CIA
  CAD --> T0
  PDP --> TOK
  PDP --> GW
  PDP --> CONS
  PDP --> CAD
  PDP --> T4
  PDP --> T5
```

### 1. Client-Specific BFF Contracts & State Machines

#### A. Retail Edge / MV3 Extension BFF (`/bff/edge/*`)

**Endpoints:**
- `POST /bff/edge/token/exchange` — Exchanges patient link / OIDC auth for an audience-bound (`aud: ext:<retailer>`), DPoP-bound (`cnf.jkt`) `ns-profile+jwt` (`EdDSA`, `30d` prescription TTL, `15m` DPoP session refresh, `profile_ver`, `kid`). Requires active `C1` + `C2` (or `C1`-only for local grading without telemetry).
- `GET /bff/edge/token/revocations?since=<cursor>` — Delta revocation list (`revoked_jtis`, `revoked_consents`, `key_manifest`) polled `<= 60s` and pushed over SSE `revocation.updated`.
- `GET /bff/edge/manifests/selectors?since=<seq>` & `GET /bff/edge/catalog/delta?cursor=<seq>` — Ed25519-signed selector manifests and catalogue deltas.
- `POST /bff/edge/telemetry/batch` — `nutriscore.telemetry/1.1` batch ingest with `Idempotency-Key` and per-install Ed25519 `sig`.

**Token, Scoring & Outbox State Machines:**

```mermaid
stateDiagram-v2
  [*] --> NoToken
  NoToken --> Active: "Verify EdDSA + iss + aud + exp + jti not revoked"
  Active --> ExpiringSoon: "now >= exp - 72h"
  Active --> ExpiredNeutral: "now >= exp (or clock rollback)"
  ExpiringSoon --> Active: "Refresh valid signed token"
  ExpiringSoon --> ExpiredNeutral: "now >= exp"
  Active --> RevokedWiped: "jti in revocation list OR C1/C2 revoked"
  ExpiringSoon --> RevokedWiped: "jti in revocation list OR C1/C2 revoked"
  ExpiredNeutral --> NoToken: "Render neutral badges + prompt clinic contact"
  RevokedWiped --> NoToken: "Zero AES-GCM key + purge IndexedDB telemetry_queue"
```

```mermaid
stateDiagram-v2
  [*] --> OfflineFallback: "Catalogue offline OR network/breaker open"
  OfflineFallback --> NeutralUngraded: "M5 generic OR review_state < ESTIMATED OR missing 4 neg nutrients"
  NeutralUngraded --> EstimatedGraded: "M1-M4 match AND review_state == ESTIMATED (no block/swap)"
  NeutralUngraded --> VerifiedGraded: "M1-M4 match AND review_state >= VERIFIED"
  VerifiedGraded --> SoftWarned: "Nutrient constraint exceeded (reason_class: clinical_soft)"
  VerifiedGraded --> HardBlocked: "Declared allergen match (reason_class: safety_hard, confirm-or-block)"
```

```mermaid
stateDiagram-v2
  [*] --> Queued: "Active C2 verified + ULID event_id + per-install sig"
  Queued --> Flushing: "15m alarm OR checkout_completed OR SW wake"
  Flushing --> Acked: "HTTP 200/202 (accepted | duplicate)"
  Flushing --> Queued: "429/5xx exponential backoff (attempts < 8)"
  Flushing --> Quarantined: "4xx schema/skew/outlier OR attempts >= 8"
  Queued --> Wiped: "C2 revoked (<= 5m SLA) OR user 1-tap delete"
  Flushing --> Wiped: "C2 revoked (HTTP 403 CONSENT_REVOKED)"
```

#### B. Clinician Dashboard & EHR Integration BFF (`/bff/clinical/*`, Zone 1)

**Endpoints:**
- `GET /bff/clinical/ehr/launch` & `POST /bff/clinical/ingestion/fhir` — SMART on FHIR EHR-launch + SMART backend services (`client_credentials` + signed JWT assertion) & structured form ingestion (`< 2 s` validation).
- `GET /bff/clinical/patients/:patient_uuid/profile` — Canonical `nutriscore.clinical_profile/1.2` + `stale` biomarker flags (`120d`/`90d`/`180d`) + unconfirmed medication-interaction prompts + guideline proposals (`gl1`).
- `POST /bff/clinical/patients/:patient_uuid/targets/compile` — Clinician-attributed compilation, dual co-sign (CKD/electrolytes/paediatrics), and HSM signing of `Clinical_Nutrition_Profile` + Zone 2 projection trigger.
- `GET /bff/clinical/patients/:patient_uuid/digest?window=7d&cursor=<...>` — Returns `nutriscore.hospital_digest/1.0` (`AS`, `VS`, `80%` CI, `intake_confidence = C * ω`, `coverage`, safety cap `50` flags, top `c_ik` contributors, `proposals`).
- `POST /bff/clinical/patients/:patient_uuid/proposals/:id/decision` — Clinician `approve | reject` on `pending_clinician_approval` dynamic adaptation proposals (`frozen_med_change` blocks auto-weights until review).
- `GET /bff/clinical/patients/:patient_uuid/export?format=fhir|pdf` — FHIR `Observation` bundle export (`AS`, `VS`, `BHI`) and PDF digest + care-management contact log (`POST /bff/clinical/patients/:patient_uuid/care-log`).

#### C. Consent & Data-Subject Rights Portal BFF (`/bff/consent/*`)

**Endpoints:**
- `GET /bff/consent/notices?lang=en|sw` — Returns active plain-language English & Kiswahili notices with `notice_hash` (`SHA-256`).
- `POST /bff/consent/grant` — Default-off explicit grant for `C1`–`C4` capturing `language`, `method` (`self | clinic_assisted | guardian`), `witness_staff_id`, `notice_hash`, `evidence_hash`, mirrored to FHIR `Consent`.
- `POST /bff/consent/revoke` — Immediate revocation updating PDP (`0 s` gateway reject), publishing to Zone 2 revocation list (`<= 1 m`), pushing SSE `consent.revoked` (`<= 5 m` client wipe), scheduling `<= 24 h` ETL exclusion + downstream notice, `<= 30 d` Silver/Gold purge, and `<= 35 d` backup age-out verification.
- `GET /bff/consent/telemetry-viewer?cursor=<...>` — Patient-visible log of exact pseudonymous events sent from their install.
- `POST /bff/consent/dsr` & `GET /bff/consent/dsr/:ticket_id` — Unified `<= 7 d` DSR workflow (`access`, `rectification`, `erasure`, `portability`, `objection`) triggering `clinical.crypto_shred_patient()` on erasure.

#### D. Insurer (`T4`) & Retailer (`T5`) Enclave BFF (`/bff/enclave/*`)

**Endpoints (Fixed Reports Only — Zero Ad-Hoc Query Parameters):**
- `GET /bff/enclave/retail/insight?window=2026-W46&cursor=<...>` — Returns `nutriscore.retail_insight/1.0` strictly from `gold.retail_insight_weekly` where `shoppers >= 20 AND orders >= 10`, with Laplace `ε = 1` count noise, opaque `SXX` segment codes, and `suppression: { k_min: 20, orders_min: 10, cells_suppressed }`.
- `GET /bff/enclave/payer/cohort-report?period=2026-11` — Returns `T4` Insurer risk cohort & trajectory forecast report (PDF/CSV/JSON) gated by active Expert Determination certificate (`expert_determination_cert_id`, risk `<= 0.09`, `k >= 20`). Member-level rows served only on `/bff/enclave/payer/member-digest` when active `C3` consent exists for that named payer.

### 2. Zero Data Residues & Zero Omitted Data Guarantees

| Guarantee | Enforcement Mechanism across Ingestion, BFF & Client |
| :--- | :--- |
| **Zero Cross-Zone Leakage** | Separate BFF DTO serializers with strict TypeScript/JSON-Schema field allow-lists (`additionalProperties: false`). Zone 1 `clinical_context` (`conditions`, `latest` labs, `patient_uuid`) is stripped before Zone 2; constraint thresholds and nutrient names are stripped from `telemetry-gateway.mjs` and Zone 4 `T5` responses (only `profile_ver` and `reason_class ∈ {safety_hard, clinical_soft, confidence_low}` pass). |
| **Zero Revoked/Erased State** | On `C2` revocation: Zone 3 gateway rejects immediately (`403 CONSENT_REVOKED`), extension wipes IndexedDB `telemetry_queue` and `observed_orders` within `<= 5 m`, Zone 2 strips `C2` capability. On `C1` revocation or DSR erasure: extension wipes AES-GCM wrapped key + token storage; Zone 1 invokes `clinical.crypto_shred_patient()` destroying `patient_keys.wrapped_dek` while keeping only HMAC-pseudonymised Merkle-anchored audit proofs (`audit.ledger`). |
| **Zero Sensitive Error/Log Residues** | Central RFC 9457 `sendProblem()` strips `req.body`, tokens, `patient_uuid`, and SQL error details; `obs/obs.js` `FORBIDDEN_CONTENT_RE` scrubs all diagnostic logs; offline fallbacks return static neutral state without cached clinical values. |
| **Zero Silent Drops (Lossless Lineage)** | Missing nutrients remain `null` + `missing_label_step` (`1..5`) + `provenance` (never `0`). Carts with `C < 0.70` emit explicit `status: 'insufficient_data'` with `coverage` & `unscored_share`. Outliers are routed to `silver.telemetry_quarantine` / `silver.catalogue_quarantine` with `reason_code` (never deleted). Suppressed enclave cells increment `cells_suppressed`. |
| **Deterministic Reconciliation** | Every BFF response carries `{ profile_ver, catalogue_ver, rule_ver, generated_at }`. List endpoints use monotonic keyset cursors `(server_ts, event_id)` or `(epoch, seq)` (no offset drift), and cart reconciliation uses `ROW_NUMBER() OVER (PARTITION BY cart_episode_id, sku_ref ORDER BY server_ts DESC, client_seq DESC)`. |

---

## Proposed Changes (Phased Remediation Plan `P0`–`P4`)

### Phase P0 — Foundations, Postgres Persistence, Residency & Immutable Audit Chain

#### [MODIFY] [package.json](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/services/api/package.json) & [store.mjs](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/services/api/src/store.mjs)
- Add `pg` (PostgreSQL pool) to `services/api/package.json` and implement `PostgresTelemetryStore` preserving `TelemetryStore` interface for unit tests while defaulting `NODE_ENV=production` / Docker runtime to live Postgres 16 persistence (removing silent in-memory fallback in cluster mode).
- Persist `SessionManager` (`session_store`, `session_denylist`), `RealtimeHub` (`stream_events`, `stream_cursors`), `ConsentRegisterService` (`consent_register`), and `CanaryController` (`flag_releases`) to PostgreSQL.

#### [NEW] `db/migrations/0006_hsm_keys_audit_checkpoints_and_dsr.sql`
- Reconcile `audit.ledger` & `audit.checkpoints` columns (`chain_id`, `seq`, `code_ver`, `input_hashes`, `after_hash`, `policy_ver`, `policy_rule`, `policy_decision`, `signature`, `tsa_token_uri`) so `scripts/verify-audit-chain.mjs` and `services/api/src/audit/verifier.mjs` match the live DDL.
- Add `clinical.patient_keys` (wrapped AES-256-GCM DEKs + `shredded_at`) and SQL `clinical.crypto_shred_patient()`, `clinical.dsr_requests`, and `exchange.token_revocations`.

#### [MODIFY] [compose.yaml](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/compose.yaml), [ci-cd.yml](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/.github/workflows/ci-cd.yml), & [scripts/](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/scripts/)
- Add `vault` (HashiCorp Vault Transit / SoftHSMv2 dev container), `opa` (Open Policy Agent PDP), and `minio-worm` (S3 Object Lock WORM storage in Docker) services to `compose.yaml`.
- Remove legacy `VITE_SUPABASE_*` and US SendGrid steps from `ci-cd.yml`; add SBOM generation (`cyclonedx` / `npm sbom`), `scripts/check-manifest-permissions.mjs` (`T-07`), and `scripts/check-residency-egress.mjs` (`T-14`).
- Add `services/api/src/audit/merkle-anchorer.mjs` (60-second Merkle root signed with HSM/Vault Ed25519 -> WORM storage + daily RFC 3161 timestamping + second-custodian export + `<= 5 min` tamper webhook alert for `T-10`).

---

### Phase P1 — Clinical Ingestion (`CIA`), Profile Compiler, Zone 2 Token Exchange, MV3 Hardening & Bronze/Silver ETL

#### [NEW] `db/migrations/0007_clinical_profiles_outcomes_and_bronze_silver.sql`
- Create `clinical.nutrition_profiles` (SCD Type-2: `profile_id`, `patient_uuid`, `version`, `supersedes`, `effective_from`, `effective_to`, `authored_by`, `clinical_context`, `constraints`, `exclusions`, `provenance`, `signature_jws`, with `EXCLUDE USING gist` non-overlapping validity).
- Create `clinical.guideline_library` (`gl1`, signed off by clinical lead), `clinical.outcome_records` (`effective_dt`, `source`, `context`, `quality`, `profile_ver_at_measure`), `clinical.medication_interactions` (`confirmed_by`, `confirmed_at`), and `clinical.care_logs`.
- Create `silver.*` & quarantine tables: `silver.telemetry_events`, `silver.telemetry_quarantine`, `silver.cart_episodes`, `silver.cart_snapshot_items`, `silver.observed_orders`, `silver.catalogue_skus`, `silver.catalogue_quarantine`, `silver.dq_gate_runs`.

#### [NEW] `services/api/src/cia/` (`fhir-mapper.mjs`, `smart-client.mjs`, `plausibility.mjs`, `profile-compiler.mjs`)
- Implement Path A (SMART backend services OAuth2 `client_credentials` + signed JWT assertion + SMART on FHIR EHR-launch context) and Path B (structured dashboard forms) converging on one canonical record (`< 2 s` validation).
- Implement all 13 LOINC/FHIR R4 mappings, UCUM conversions (`NGSP = 0.09148 * IFCC + 2.152`, `mg/dL = mmol/L * 18.016`), plausibility ranges, BMI auto-derivation, staleness detection (`120d`/`90d`/`180d`), 4-tier source precedence, medication-interaction proposals, and `gl1` Guideline Library proposal generator.
- Implement Profile Compiler producing `nutriscore.clinical_profile/1.2` (Zone 1) and triggering Zone 2 projection only when clinician attribution + timestamp are verified.

#### [MODIFY] [dpt.ts](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/shared/dpt.ts), [profile-token.ts](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/shared/profile-token.ts), & [NEW] `services/api/src/exchange/` (`token-service.mjs`, `key-splitter.mjs`)
- Fix `dpt.ts` `bandValue` so `_max` values NEVER round upward (`AGENTS.md` Rule 4); unify on `ns-profile+jwt` (`EdDSA`, `30d` prescription TTL, `aud: ext:<retailer>`, `cnf.jkt` DPoP binding).
- Implement Zone 2 split-key derivation: `Shopper_ID = Base64url(Trunc128(HMAC-SHA256(HKDF-SHA256(K_master_retail, r || e, 'shopper-id/v1'), patient_uuid || r)))` (`90d` epoch), `Payer_ID` (`K_master_payer`, `12m` epoch), blind-join endpoint, and signed 90-day key rotation manifest (`/bff/edge/keys/manifest.json`).

#### [MODIFY] [src/extension/](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/src/extension/manifest.json)
- **`manifest.json`**: Add `exclude_matches` (`*://*/*checkout/payment*`, `*://*/*account*`, `*://*/*login*`) to all `content_scripts`; audit minimal permissions via CI `T-07`.
- **`secure-token-store.js` [NEW] & `entitlement.js`**: Store `Dietary_Profile_Token` encrypted with AES-GCM under a non-extractable WebCrypto `CryptoKey` in IndexedDB; poll/stream `/bff/edge/token/revocations`; on expiry or revocation, clear token/queue and show neutral badges + clinic prompt.
- **`adapters/adapter-core.js`, `content.js`, `scanner.js`**: Unify runtime `content_scripts` onto `RetailerAdapter` (`naivas`, `carrefour_ke`, `quickmart`), enforce `matchesUrl()` allow/exclude paths fail-closed, run extraction priority `JSON-LD -> data-* -> microdata -> visible tile text`, add leading-edge trigger + `100–150 ms` debounce, wire signed selector manifests (`/bff/edge/selectors/manifest`), and add `confirm-and-override` Shadow DOM dialog (`textContent` / sanitized DOM nodes, zero `innerHTML`).
- **`db.js`, `engine/kernel.js`, `engine/policy.js`, `engine/scorers/energy-dense.js`, `background.js`, & `pipeline/disease-engine.js` [DELETE]**:
  - Delete/decommission client-side `disease-engine.js` & condition names (`P3`).
  - Fix `ScorerEnergyDense.score()` return contract; update `kernel.js` & `grading.ts` to `0.2390` & `393.4`, censored values (`<0.5 g -> 0.25`, `trace -> 0` + flag), liquid `density_assumed`, Atwater & full component bounds; implement `M4` Jaro-Winkler + char 3-gram TF-IDF + calibrated logistic regression + `M5` KFCT generic fallback.
  - Align `telemetry-gateway.mjs`, `telemetry-envelope.ts`, and `db.js` to canonical `nutriscore.telemetry/1.1` event types & `reason_class ∈ {safety_hard, clinical_soft, confidence_low}`; sign with per-install WebCrypto key (`sig`); flush on `checkout_completed`; wire active `C2` check & immediate `purgeTelemetryQueue()` on revocation (`<= 5 m`).

#### [NEW] `pipelines/` (Containerized dbt-postgres + Python Worker + Dagster/Cron)
- Bronze 30-day TTL purge, Silver 24-month retention purge, 5-step missing-label catalogue normaliser, 7 outlier detectors -> `silver.telemetry_quarantine` (including 7d Hampel `3 MADs`), 4-step cart episode deduplication (`ROW_NUMBER()` + `order_hash`), and Stream C weekly BP `>=3`-reading mean + HbA1c cadence transforms.

---

### Phase P2 — Adherence & Variance Engine, Dynamic Adaptation, Zero-Residue BFF & Data Quality Gates (Pilot Gate 0)

#### [NEW] `db/migrations/0008_gold_scoring_adaptation_and_enclaves.sql` & `pipelines/scoring/`
- Implement **Exposure & Adherence Engine** (`E_k(W)`, `D ∈ [3,14]`, `Var(E_k)`, `intake_confidence = C * ω`, `C >= 0.70` check -> `insufficient_data`, `V_k`, `VS`, `c_ik`, `AS`, `h_k`, safety cap `<= 50`, `80%` CI, `α = 0.3` smoothing + 4w median, `BHI` `(40 - pts)/55 * 100`).
- Implement **Dynamic Adaptation Engine** (Theil–Sen slope + 90% CI, adherence × trend matrix, bounded `η = 0.2` ±15% clip & `0.05` floor, `4w`/`12w` cadence, med-change freeze, `pending_clinician_approval` proposals, 8-week shadow-mode flag).
- Implement **7 Data Quality Gates** job (`>=99.5%` schema, `100%` consent linkage, `<1%` post-dedup dupes, P95 lateness `<24h`, `>=80%` catalogue completeness, `<0.5%` unit failures, `100%` lineage) with 14-day consecutive pass tracker (`T-11`).

#### [NEW] `services/api/src/bff/router.mjs` & [MODIFY] `src/ui/src/cad/` + `src/ui/src/app/`
- Wire OPA/Cedar PDP + `authz.ts` PEPs across `/bff/edge/*`, `/bff/clinical/*`, `/bff/consent/*`, `/bff/enclave/*`, and remove unauthenticated `/v1/auth/session`, `/v1/consent/*`, and `/v1/canary/*` routes from [server.mjs](file:///c:/Users/USER/Documents/NUT-04%20Checkout%20Tool/services/api/src/server.mjs).
- Upgrade CAD UI (`ClinicianWorkspaceView`, `PatientTargetsView`, `PatientLinkingConsentView`) with EHR-launch / structured vitals-labs form, stale-biomarker & medication-interaction confirmation cards, `nutriscore.hospital_digest/1.0` dashboard + PDF/FHIR export, adaptation approval queue, and care-management log.
- Upgrade Shopper UI (`ShopperPrivacyTab`, `ConsentGate.tsx`) with real `C1`–`C4` EN/SW consent receipts (`clinic_assisted` / `guardian`), Patient **Telemetry Viewer**, **1-tap Consent Revocation**, and active DSR ticket portal.

---

### Phase P3 — Pilot Shadow Mode, Validation Suites & Live Canaries

- Run **8-week shadow mode** for Dynamic Adaptation comparing proposals vs. clinician decisions.
- Add **Top-500 SKU per retailer** regression fixtures (`naivas`, `carrefour_ke`, `quickmart`), **Cohen's kappa** pilot validation script (40 patient-weeks), **Fairness slices** report (retailer × price tier × household size), and nightly GitHub/Docker **live selector canary** (`> 2%` failure alert).

---

### Phase P4 — Scale (`T4` Insurer Enclave, `T5` Retail Enclave, Segmentation, Predictive ML, Recommender v2)

- Create isolated `enclave_t4` and `enclave_t5` Postgres schemas/roles (`NOLOGIN NOBYPASSRLS`, zero cross-enclave grants).
- Implement **3-layer Segmentation** (Zone 1 clinical phenotype rules -> opaque `SXX` codes; Gower + HDBSCAN/k-prototypes with silhouette `>= 0.25`, Jaccard `>= 0.75`, 2-window hysteresis; 10% nudge holdout + Qini + price elasticity; `I4` anti-discrimination check).
- Implement **Cold-Start Bayesian & Predictive ML** gated behind `>= 500` patient-quarters & `>= 10` events per predictor, with model cards, SHAP top-3 + CI, and PSI `> 0.2` drift alert.
- Implement **Two-Stage Recommender v2** (`Stage 1` eligibility + `+10%` price cap + `>= VERIFIED`; `Stage 2` `U(a|o)` with `w_c >= 0.40` floor; Thompson sampling with `90%` CG floor; sponsorship `<= 1` in 3, `<= 3%` utility delta, labelled & logged).
- Implement **`nutriscore.retail_insight/1.0`** & **`T4` Insurer Reports** enforcing `k >= 20` shoppers AND `>= 10` orders suppression, Laplace `ε = 1` noise, Expert Determination certificate check, and `T-09` linkage-attack risk `<= 0.09` verification.

---

## Verification Plan

### Automated Tests & CI Blocking Gates

All host execution obeys `AGENTS.md` Rule 1 (Docker-only via `.\bin\nut.ps1 ci` / `docker compose`):

1. **Containerized CI Gate (`.\bin\nut.ps1 ci`):** Existing 15 gates PLUS new `check-manifest-permissions.mjs` (`T-07`), `check-residency-egress.mjs` (`T-14`), and `check-no-legacy-disease-engine.mjs`.
2. **Acceptance Test Matrix (`T-01`–`T-15`) Automated Suites:**
   - `T-01` & `T-02`: `vitest` + Postgres integration tests hitting `/bff/edge/token/exchange` and `NutriEntitlement.verifyToken` (schema red-team, 1-byte tamper, wrong `aud`, expiry -> neutral, `jti` revocation).
   - `T-03` & `T-06` & `T-08` & `T-13`: **`@playwright/test` E2E Extension Suite** (`docker compose --profile e2e run --rm e2e`):
     - `T-03`: 100 recorded fixture pages across `naivas`, `carrefour_ke`, `quickmart` asserting first-mutation-to-painted-badge `P95 <= 120 ms` (hard fail `> 200 ms`).
     - `T-06`: Network capture on fixture `/login`, `/account`, `/checkout/payment` asserting zero outbound telemetry and inactive adapter.
     - `T-08`: Live `C2` consent revocation during active shopping session asserting immediate gateway `403`, extension stop + queue wipe `<= 5 m`, and audit entry.
     - `T-13`: Catalogue offline / empty store asserting neutral badges and zero blocks.
   - `T-04` & `T-05` & `T-12`: `vitest` + `dbt test` suites verifying 20-product workbook + top-500 SKUs/retailer (`T-04`), labelled SKU mapping precision `M1`–`M3 >= 99.5%` & `M4 >= 97% @ 0.92` (`T-05`), and scoring property tests + worked example `AS = 57.5, VS = 0.28` (`T-12`).
   - `T-09` & `T-11`: Python/Postgres verification jobs checking linkage-attack risk `<= 0.09` & `k >= 20` (`T-09`) and 14-day consecutive pass of all 7 DQ gates (`T-11`).
   - `T-10` & `T-14` & `T-15`: Live Postgres audit tamper + `<= 5 m` webhook alert (`T-10`), Docker network egress scan (`T-14`), and automated `pg_dump` -> `pg_restore` + `verify-audit-chain.mjs` (`T-15`).

### Manual & Browser Visual Verification

- Use the `browser` subagent against the running Docker `dev` stack (`https://localhost:8443/cad/` and unpacked `./dist/extension` on mock-retailers) to verify:
  - Clinical CAD EHR-launch/form flow, `nutriscore.hospital_digest/1.0` charts/KPIs, dark mode, responsive layout, z-index stacking, and zero console/API errors (`building-data-apps` acceptance checklist).
  - Extension Shadow DOM confirm-and-override dialog, Consent & DSR Portal EN/SW toggle, Telemetry Viewer, and 1-tap revocation flow.
