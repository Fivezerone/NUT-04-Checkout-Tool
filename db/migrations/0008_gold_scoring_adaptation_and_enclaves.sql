-- migrate:up
-- db/migrations/0008_gold_scoring_adaptation_and_enclaves.sql
-- Phase P2: Gold Scoring, Dynamic Adaptation, Analytics & Purpose-Isolated Enclave Roles.
-- References: Spec §3.1–§3.4, §4.1–§4.5, §5.3; AGENTS.md Rule 5; T-09, T-11, T-12.

-- ---------------------------------------------------------------------------
-- 1. Enclave Roles (NOLOGIN NOBYPASSRLS — zero cross-enclave access)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'enclave_t0') THEN
    CREATE ROLE enclave_t0 NOLOGIN NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'enclave_t4') THEN
    CREATE ROLE enclave_t4 NOLOGIN NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'enclave_t5') THEN
    CREATE ROLE enclave_t5 NOLOGIN NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Gold Adherence, Nutrient Variance, BHI & Item Contribution Tables (§3.1-3.2)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gold.weekly_adherence (
  adherence_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid        uuid NOT NULL,
  profile_version     integer NOT NULL,
  window_start        date NOT NULL,
  window_end          date NOT NULL,
  status              text NOT NULL CHECK (status IN ('scored', 'insufficient_data', 'suppressed')),
  spend_coverage_c    double precision NOT NULL,
  intake_confidence   double precision NOT NULL,
  household_adult_eq  double precision NOT NULL DEFAULT 1.0,
  interval_days_d     double precision NOT NULL DEFAULT 7.0,
  adherence_score_raw double precision,
  adherence_score_ema double precision,
  adherence_median_4w double precision,
  adherence_ci80_low  double precision,
  adherence_ci80_high double precision,
  composite_vs        double precision,
  bhi_score           double precision,
  safety_capped       boolean NOT NULL DEFAULT false,
  computed_at         timestamptz NOT NULL DEFAULT now(),
  code_version        text NOT NULL,
  UNIQUE (tenant_id, patient_uuid, window_start, window_end)
);

SELECT app_private.apply_tenant_wall('gold.weekly_adherence');

CREATE TABLE IF NOT EXISTS gold.nutrient_variances (
  id              bigserial PRIMARY KEY,
  adherence_id    uuid NOT NULL REFERENCES gold.weekly_adherence(adherence_id) ON DELETE CASCADE,
  tenant_id       uuid NOT NULL REFERENCES public.tenants(id),
  nutrient        text NOT NULL,
  exposure_ek     double precision NOT NULL,
  exposure_ci_low double precision NOT NULL,
  exposure_ci_high double precision NOT NULL,
  target_value    double precision NOT NULL,
  target_mode     text NOT NULL CHECK (target_mode IN ('max', 'min', 'band')),
  rel_variance_vk double precision NOT NULL,
  decay_score_sk  double precision NOT NULL,
  weight_wk       double precision NOT NULL,
  halving_hk      double precision NOT NULL
);

SELECT app_private.apply_tenant_wall('gold.nutrient_variances');

CREATE TABLE IF NOT EXISTS gold.item_contributions (
  id                bigserial PRIMARY KEY,
  adherence_id      uuid NOT NULL REFERENCES gold.weekly_adherence(adherence_id) ON DELETE CASCADE,
  tenant_id         uuid NOT NULL REFERENCES public.tenants(id),
  sku_id            text NOT NULL,
  nutrient          text NOT NULL,
  contribution_cik  double precision NOT NULL,
  share_of_overshoot double precision NOT NULL
);

SELECT app_private.apply_tenant_wall('gold.item_contributions');

-- ---------------------------------------------------------------------------
-- 3. Dynamic Adaptation Proposals & 8-Week Shadow Mode Logs (§3.3)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gold.adaptation_proposals (
  proposal_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid         uuid NOT NULL,
  biomarker            text NOT NULL CHECK (biomarker IN ('sbp', 'dbp', 'hba1c')),
  trend_class          text NOT NULL CHECK (trend_class IN ('INSUFFICIENT', 'PLATEAU', 'IMPROVING', 'WORSENING')),
  theil_sen_slope      double precision,
  slope_ci90_low       double precision,
  slope_ci90_high      double precision,
  adherence_tier       text NOT NULL CHECK (adherence_tier IN ('HIGH', 'MODERATE', 'LOW', 'INSUFFICIENT')),
  matrix_action        text NOT NULL,
  frozen_by_med_change boolean NOT NULL DEFAULT false,
  shadow_mode          boolean NOT NULL DEFAULT true,
  current_weights      jsonb NOT NULL,
  proposed_weights     jsonb NOT NULL,
  proposed_limits      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status               text NOT NULL DEFAULT 'pending_clinician' CHECK (status IN ('shadow_logged', 'pending_clinician', 'approved', 'rejected', 'frozen')),
  clinician_id         text,
  clinician_decided_at timestamptz,
  decision_reason      text,
  created_at           timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('gold.adaptation_proposals');

CREATE TABLE IF NOT EXISTS gold.shadow_divergence_logs (
  log_id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid       uuid NOT NULL,
  proposal_id        uuid REFERENCES gold.adaptation_proposals(proposal_id) ON DELETE SET NULL,
  baseline_weights   jsonb NOT NULL,
  adaptive_weights   jsonb NOT NULL,
  l1_divergence      double precision NOT NULL,
  max_step_delta_pct double precision NOT NULL,
  logged_at          timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('gold.shadow_divergence_logs');

-- ---------------------------------------------------------------------------
-- 4. Hospital Digests, Segments, Predictive Scores & Isolated T4/T5 Reports
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gold.hospital_digests (
  digest_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid   uuid NOT NULL,
  schema_version text NOT NULL DEFAULT 'nutriscore.hospital_digest/1.0',
  payload        jsonb NOT NULL,
  generated_at   timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('gold.hospital_digests');

CREATE TABLE IF NOT EXISTS gold.segments (
  segment_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid    uuid NOT NULL,
  clinical_code   text NOT NULL,
  behavioral_cluster text NOT NULL,
  silhouette_score double precision NOT NULL,
  jaccard_stability double precision NOT NULL,
  hysteresis_windows integer NOT NULL DEFAULT 2,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, patient_uuid)
);

SELECT app_private.apply_tenant_wall('gold.segments');

CREATE TABLE IF NOT EXISTS gold.predictive_scores (
  score_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid   uuid NOT NULL,
  model_mode     text NOT NULL CHECK (model_mode IN ('cold_start_bayesian', 'calibrated_ml')),
  outcome_target text NOT NULL,
  risk_score     double precision NOT NULL,
  psi_drift      double precision NOT NULL DEFAULT 0,
  calibration_ece double precision,
  feature_refs   jsonb NOT NULL DEFAULT '[]'::jsonb,
  computed_at    timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('gold.predictive_scores');

CREATE TABLE IF NOT EXISTS gold.enclave_t4_reports (
  report_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_org_id        text NOT NULL,
  period_quarter      text NOT NULL,
  cohort_size_k       integer NOT NULL CHECK (cohort_size_k >= 20),
  total_orders        integer NOT NULL CHECK (total_orders >= 10),
  epsilon             double precision NOT NULL DEFAULT 1.0,
  linkage_risk_max    double precision NOT NULL CHECK (linkage_risk_max <= 0.09),
  expert_cert_ref     text NOT NULL,
  aggregated_metrics  jsonb NOT NULL,
  generated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gold.enclave_t5_reports (
  report_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id         text NOT NULL,
  schema_version      text NOT NULL DEFAULT 'nutriscore.retail_insight/1.0',
  window_start        date NOT NULL,
  window_end          date NOT NULL,
  cohort_size_k       integer NOT NULL CHECK (cohort_size_k >= 20),
  total_orders        integer NOT NULL CHECK (total_orders >= 10),
  epsilon             double precision NOT NULL DEFAULT 1.0,
  aggregated_metrics  jsonb NOT NULL,
  generated_at        timestamptz NOT NULL DEFAULT now()
);

-- Enforce Strict Enclave Separation (Spec §5.3 & Acceptance Test T-09)
REVOKE ALL ON SCHEMA clinical, silver, exchange, audit FROM enclave_t4, enclave_t5;
REVOKE ALL ON ALL TABLES IN SCHEMA clinical, silver, exchange, audit FROM enclave_t4, enclave_t5;
REVOKE ALL ON ALL TABLES IN SCHEMA gold FROM enclave_t4, enclave_t5;

GRANT USAGE ON SCHEMA gold TO enclave_t0, enclave_t4, enclave_t5, authenticated, service_role;
GRANT SELECT ON gold.weekly_adherence, gold.nutrient_variances, gold.item_contributions,
  gold.adaptation_proposals, gold.hospital_digests, gold.segments, gold.predictive_scores
  TO enclave_t0, authenticated, service_role;
GRANT INSERT, UPDATE ON gold.weekly_adherence, gold.nutrient_variances, gold.item_contributions,
  gold.adaptation_proposals, gold.shadow_divergence_logs, gold.hospital_digests,
  gold.segments, gold.predictive_scores
  TO service_role;

GRANT SELECT ON gold.enclave_t4_reports TO enclave_t4, service_role;
GRANT INSERT ON gold.enclave_t4_reports TO service_role;

GRANT SELECT ON gold.enclave_t5_reports TO enclave_t5, service_role;
GRANT INSERT ON gold.enclave_t5_reports TO service_role;

-- migrate:down
REVOKE ALL ON ALL TABLES IN SCHEMA gold FROM enclave_t0, enclave_t4, enclave_t5;
DROP TABLE IF EXISTS gold.enclave_t5_reports CASCADE;
DROP TABLE IF EXISTS gold.enclave_t4_reports CASCADE;
DROP TABLE IF EXISTS gold.predictive_scores CASCADE;
DROP TABLE IF EXISTS gold.segments CASCADE;
DROP TABLE IF EXISTS gold.hospital_digests CASCADE;
DROP TABLE IF EXISTS gold.shadow_divergence_logs CASCADE;
DROP TABLE IF EXISTS gold.adaptation_proposals CASCADE;
DROP TABLE IF EXISTS gold.item_contributions CASCADE;
DROP TABLE IF EXISTS gold.nutrient_variances CASCADE;
DROP TABLE IF EXISTS gold.weekly_adherence CASCADE;
DROP ROLE IF EXISTS enclave_t5;
DROP ROLE IF EXISTS enclave_t4;
DROP ROLE IF EXISTS enclave_t0;
