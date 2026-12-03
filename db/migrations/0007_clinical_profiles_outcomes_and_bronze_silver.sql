-- migrate:up
-- db/migrations/0007_clinical_profiles_outcomes_and_bronze_silver.sql
-- Phase P1: Clinical Nutrition Profiles (SCD-2), Guideline Library v1, Outcome Records,
-- Medication Interactions, Care Logs, Silver/Quarantine Tables & Cart Episode Dedup.
-- References: Spec §1.2, §2.1-§2.7, §4.5; AGENTS.md Rules 4 & 5.

CREATE SCHEMA IF NOT EXISTS silver;
CREATE SCHEMA IF NOT EXISTS gold;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- 1. Zone 1: Guideline Library v1 & Clinical Nutrition Profiles (SCD Type-2)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinical.guideline_library (
  rule_id               text PRIMARY KEY,
  library_version       text NOT NULL DEFAULT 'gl1@2026-10',
  condition_code        text NOT NULL,
  nutrient              text NOT NULL,
  basis                 text NOT NULL DEFAULT 'per_day',
  default_max           numeric,
  default_min           numeric,
  strict_max            numeric,
  requires_clinician_only boolean NOT NULL DEFAULT false,
  clinical_lead_signoff text,
  signed_off_at         timestamptz,
  basis_note            text NOT NULL
);

INSERT INTO clinical.guideline_library (
  rule_id, library_version, condition_code, nutrient, basis, default_max, default_min, strict_max, requires_clinician_only, basis_note
) VALUES
  ('GL1-HTN-01', 'gl1@2026-10', 'I10',   'sodium_mg',      'per_day', 2000, NULL, 1500, false, 'WHO sodium guidance; Kenya 30% salt cut target'),
  ('GL1-T2D-01', 'gl1@2026-10', 'E11',   'free_sugars_pct','per_day', 10,   NULL, NULL, false, 'WHO free sugars <10% of energy'),
  ('GL1-T2D-03', 'gl1@2026-10', 'E11',   'fibre_g',        'per_day', NULL, 25,   NULL, false, 'Clinician protocol >=25 g/day'),
  ('GL1-OB-01',  'gl1@2026-10', 'E66',   'sat_fat_pct',    'per_day', 10,   NULL, NULL, false, 'Saturated fat <10% of energy'),
  ('GL1-OB-02',  'gl1@2026-10', 'E66',   'nova4_cap_pct',  'per_day', 30,   NULL, NULL, false, 'NOVA group 4 share cap'),
  ('GL1-CKD-01', 'gl1@2026-10', 'N18',   'potassium_mg',   'per_day', NULL, NULL, NULL, true,  'Stage-dependent; clinician-set only, no default'),
  ('GL1-CKD-02', 'gl1@2026-10', 'N18',   'phosphorus_mg',  'per_day', NULL, NULL, NULL, true,  'Stage-dependent; clinician-set only, no default'),
  ('GL1-CKD-03', 'gl1@2026-10', 'N18',   'protein_g',      'per_day', NULL, NULL, NULL, true,  'Stage-dependent; clinician-set only, no default')
ON CONFLICT (rule_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS clinical.nutrition_profiles (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id       text NOT NULL,
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid     uuid NOT NULL,
  version          integer NOT NULL CHECK (version >= 1),
  supersedes       integer,
  effective_from   timestamptz NOT NULL DEFAULT now(),
  effective_to     timestamptz,
  expires_at       timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  authored_by      jsonb NOT NULL,
  clinical_context jsonb NOT NULL,
  constraints      jsonb NOT NULL,
  exclusions       jsonb NOT NULL DEFAULT '[]'::jsonb,
  provenance       jsonb NOT NULL,
  signature        jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, patient_uuid, version)
);

SELECT app_private.apply_tenant_wall('clinical.nutrition_profiles');

-- ---------------------------------------------------------------------------
-- 2. Zone 1: Stream C Outcome Records, Medication Interactions & Care Logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinical.outcome_records (
  outcome_id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid            uuid NOT NULL,
  metric                  text NOT NULL CHECK (metric IN ('hba1c_pct', 'sbp_mmhg', 'dbp_mmhg', 'weight_kg', 'bmi', 'egfr', 'potassium_mmol_l', 'fasting_glucose_mg_dl')),
  value_norm              double precision NOT NULL,
  unit                    text NOT NULL,
  effective_dt            timestamptz NOT NULL,
  recorded_at             timestamptz NOT NULL DEFAULT now(),
  source                  text NOT NULL CHECK (source IN ('lab', 'clinic', 'home_device', 'patient_entered', 'clinician_override', 'structured_form', 'fhir_feed')),
  context                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  quality                 text NOT NULL DEFAULT 'verified' CHECK (quality IN ('verified', 'unverified', 'outlier_flagged', 'stale')),
  profile_ver_at_measure  integer,
  provenance              jsonb NOT NULL DEFAULT '{}'::jsonb
);

SELECT app_private.apply_tenant_wall('clinical.outcome_records');
CREATE INDEX IF NOT EXISTS idx_outcome_records_patient_metric_dt
  ON clinical.outcome_records (tenant_id, patient_uuid, metric, effective_dt DESC);

CREATE TABLE IF NOT EXISTS clinical.medication_interactions (
  interaction_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid     uuid NOT NULL,
  med_class        text NOT NULL,
  medication_code  text,
  nutrient_caution text NOT NULL,
  guidance         text NOT NULL,
  status           text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'dismissed')),
  confirmed_by     text,
  confirmed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('clinical.medication_interactions');

CREATE TABLE IF NOT EXISTS clinical.care_logs (
  log_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid     uuid NOT NULL,
  staff_id         text NOT NULL,
  channel          text NOT NULL CHECK (channel IN ('in_person', 'phone', 'video', 'async_review')),
  duration_minutes integer NOT NULL CHECK (duration_minutes >= 1 AND duration_minutes <= 480),
  notes            text NOT NULL DEFAULT '',
  logged_at        timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('clinical.care_logs');

-- ---------------------------------------------------------------------------
-- 3. Silver Zone: Validated Events, Quarantine, Cart Episodes & Catalogue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS silver.telemetry_events (
  event_id        char(26) PRIMARY KEY,
  server_ts       timestamptz NOT NULL DEFAULT now(),
  client_ts       timestamptz NOT NULL,
  clock_skew_flag boolean NOT NULL DEFAULT false,
  shopper_id      text NOT NULL,
  retailer_id     text NOT NULL,
  session_id      text NOT NULL,
  cart_episode_id text NOT NULL,
  event_type      text NOT NULL,
  consent_ref     text NOT NULL,
  profile_ver     integer,
  client_seq      bigint NOT NULL,
  ext_ver         text NOT NULL,
  catalogue_ver   text NOT NULL,
  payload         jsonb NOT NULL,
  lineage_hash    text NOT NULL
);

CREATE TABLE IF NOT EXISTS silver.telemetry_quarantine (
  quarantine_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id       text,
  shopper_id     text,
  retailer_id    text,
  reason_code    text NOT NULL,
  raw_event      jsonb NOT NULL,
  quarantined_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS silver.cart_episodes (
  cart_episode_id    text PRIMARY KEY,
  shopper_id         text NOT NULL,
  retailer_id        text NOT NULL,
  retailer_cart_hash text,
  started_at         timestamptz NOT NULL,
  last_activity_at   timestamptz NOT NULL,
  ended_at           timestamptz,
  end_reason         text CHECK (end_reason IN ('checkout_completed', 'inactivity_14d')),
  order_hash         text UNIQUE,
  total_minor        bigint
);

CREATE TABLE IF NOT EXISTS silver.cart_snapshot_items (
  id              bigserial PRIMARY KEY,
  cart_episode_id text NOT NULL,
  shopper_id      text NOT NULL,
  retailer_id     text NOT NULL,
  sku_ref         text NOT NULL,
  qty             integer NOT NULL,
  unit_price_minor bigint NOT NULL DEFAULT 0,
  server_ts       timestamptz NOT NULL,
  client_seq      bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_silver_cart_items_dedup
  ON silver.cart_snapshot_items (cart_episode_id, sku_ref, server_ts DESC, client_seq DESC);

CREATE TABLE IF NOT EXISTS silver.catalogue_skus (
  sku_id             text PRIMARY KEY,
  retailer_id        text NOT NULL,
  retailer_sku       text NOT NULL,
  gtin               text,
  title              text NOT NULL,
  brand              text,
  category           text NOT NULL,
  pack_mass_g        double precision,
  edible_fraction    double precision NOT NULL DEFAULT 1.0,
  price_minor        bigint NOT NULL DEFAULT 0,
  in_stock           boolean NOT NULL DEFAULT true,
  review_state       text NOT NULL CHECK (review_state IN ('REJECTED', 'UNVERIFIED', 'ESTIMATED', 'VERIFIED', 'HIGH_CONFIDENCE')),
  fsa_points         integer,
  grade              text CHECK (grade IN ('A', 'B', 'C', 'D', 'E')),
  energy_kcal_100g   double precision,
  sugars_g_100g      double precision,
  sat_fat_g_100g     double precision,
  sodium_mg_100g     double precision,
  fibre_g_100g       double precision,
  protein_g_100g     double precision,
  carbs_g_100g       double precision,
  fat_g_100g         double precision,
  nova_group         smallint CHECK (nova_group BETWEEN 1 AND 4),
  allergens          text[] NOT NULL DEFAULT '{}',
  sponsored          boolean NOT NULL DEFAULT false,
  density_assumed    boolean NOT NULL DEFAULT false,
  censored_flags     jsonb NOT NULL DEFAULT '{}'::jsonb,
  provenance         jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS silver.catalogue_quarantine (
  quarantine_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku_id         text,
  retailer_id    text,
  reason_code    text NOT NULL,
  raw_record     jsonb NOT NULL,
  quarantined_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS silver.dq_gate_runs (
  run_id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date           date NOT NULL UNIQUE,
  schema_conf_pct    double precision NOT NULL,
  consent_link_pct   double precision NOT NULL,
  post_dedup_dup_pct double precision NOT NULL,
  lateness_p95_hours double precision NOT NULL,
  catalogue_comp_pct double precision NOT NULL,
  unit_fail_pct      double precision NOT NULL,
  lineage_pct        double precision NOT NULL,
  all_passed         boolean NOT NULL,
  details            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now()
);

GRANT USAGE ON SCHEMA silver, gold TO service_role;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA clinical TO authenticated, service_role;
GRANT SELECT ON clinical.guideline_library TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA silver TO service_role;

-- migrate:down
DROP TABLE IF EXISTS silver.dq_gate_runs CASCADE;
DROP TABLE IF EXISTS silver.catalogue_quarantine CASCADE;
DROP TABLE IF EXISTS silver.catalogue_skus CASCADE;
DROP TABLE IF EXISTS silver.cart_snapshot_items CASCADE;
DROP TABLE IF EXISTS silver.cart_episodes CASCADE;
DROP TABLE IF EXISTS silver.telemetry_quarantine CASCADE;
DROP TABLE IF EXISTS silver.telemetry_events CASCADE;
DROP TABLE IF EXISTS clinical.care_logs CASCADE;
DROP TABLE IF EXISTS clinical.medication_interactions CASCADE;
DROP TABLE IF EXISTS clinical.outcome_records CASCADE;
DROP TABLE IF EXISTS clinical.nutrition_profiles CASCADE;
DROP TABLE IF EXISTS clinical.guideline_library CASCADE;
DROP SCHEMA IF EXISTS gold CASCADE;
DROP SCHEMA IF EXISTS silver CASCADE;
