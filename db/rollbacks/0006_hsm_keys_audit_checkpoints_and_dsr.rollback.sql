-- Rollback for 0006_hsm_keys_audit_checkpoints_and_dsr.sql
DROP FUNCTION IF EXISTS clinical.execute_retention_purge(boolean);
DROP FUNCTION IF EXISTS clinical.crypto_shred_patient(uuid, uuid, text);
DROP TABLE IF EXISTS exchange.revocation_notices CASCADE;
DROP TABLE IF EXISTS exchange.token_revocations CASCADE;
DROP TABLE IF EXISTS exchange.signing_keys CASCADE;
DROP TABLE IF EXISTS clinical.dsr_requests CASCADE;
DROP TABLE IF EXISTS clinical.retention_policies CASCADE;
DROP TABLE IF EXISTS clinical.patient_keys CASCADE;
DROP TRIGGER IF EXISTS trg_prevent_audit_checkpoints_mutation ON audit.checkpoints;
DROP FUNCTION IF EXISTS audit.prevent_checkpoints_mutation();
DROP TABLE IF EXISTS audit.checkpoints CASCADE;
DROP FUNCTION IF EXISTS app_private.apply_tenant_wall(regclass);
