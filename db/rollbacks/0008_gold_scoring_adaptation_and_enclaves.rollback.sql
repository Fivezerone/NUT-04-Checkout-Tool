-- db/rollbacks/0008_gold_scoring_adaptation_and_enclaves.rollback.sql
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
