-- Rollback for 0007_clinical_profiles_outcomes_and_bronze_silver.sql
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
