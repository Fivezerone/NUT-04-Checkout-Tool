-- migrate:up
-- db/migrations/0006_hsm_keys_audit_checkpoints_and_dsr.sql
-- Phase P0: Immutable Audit Checkpoints, Crypto-Shredding, DSR Workflow,
-- Split-Key Revocations, and Consent Receipt Enhancements.
-- References: Spec §1.2, §5.3, §5.4; AGENTS.md Rules 4 & 5; ADR-012.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Restrictive Tenant-Wall Helper (scripts/check-rls-policies.mjs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.apply_tenant_wall(target_table regclass)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target_table);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target_table);
  EXECUTE format('DROP POLICY IF EXISTS tenant_wall ON %s', target_table);
  EXECUTE format(
    'CREATE POLICY tenant_wall ON %s AS RESTRICTIVE FOR ALL TO authenticated ' ||
    'USING (tenant_id::text = NULLIF(app_private.claims()->>''tenant_id'', '''') OR app_private.app_role() = ''super_admin'') ' ||
    'WITH CHECK (tenant_id::text = NULLIF(app_private.claims()->>''tenant_id'', '''') OR app_private.app_role() = ''super_admin'')',
    target_table
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Reconcile audit.ledger & Add audit.checkpoints (Spec §5.4, T-10)
-- ---------------------------------------------------------------------------
ALTER TABLE audit.ledger
  ADD COLUMN IF NOT EXISTS chain_id text NOT NULL DEFAULT 'platform',
  ADD COLUMN IF NOT EXISTS event_id text,
  ADD COLUMN IF NOT EXISTS actor_code_ver text,
  ADD COLUMN IF NOT EXISTS purpose text,
  ADD COLUMN IF NOT EXISTS subject_ref text,
  ADD COLUMN IF NOT EXISTS before_hash text,
  ADD COLUMN IF NOT EXISTS after_hash text,
  ADD COLUMN IF NOT EXISTS policy_ver text,
  ADD COLUMN IF NOT EXISTS policy_rule text,
  ADD COLUMN IF NOT EXISTS policy_decision text,
  ADD COLUMN IF NOT EXISTS signature text,
  ADD COLUMN IF NOT EXISTS payload_mac text;

CREATE INDEX IF NOT EXISTS idx_audit_ledger_chain_seq
  ON audit.ledger (chain_id, seq);

CREATE TABLE IF NOT EXISTS audit.checkpoints (
  checkpoint_id     bigserial PRIMARY KEY,
  chain_id          text NOT NULL DEFAULT 'platform',
  epoch             bigint NOT NULL,
  seq_from          bigint NOT NULL,
  seq_to            bigint NOT NULL,
  leaf_count        integer NOT NULL CHECK (leaf_count > 0),
  merkle_root       text NOT NULL,
  signature         text NOT NULL,
  kid               text NOT NULL,
  worm_uri          text,
  tsa_token_uri     text,
  custodian_receipt text,
  anchored_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (chain_id, epoch)
);

CREATE OR REPLACE FUNCTION audit.prevent_checkpoints_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit.checkpoints is append-only WORM storage; UPDATE and DELETE are prohibited';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_checkpoints_mutation ON audit.checkpoints;
CREATE TRIGGER trg_prevent_audit_checkpoints_mutation
  BEFORE UPDATE OR DELETE ON audit.checkpoints
  FOR EACH ROW EXECUTE FUNCTION audit.prevent_checkpoints_mutation();

ALTER TABLE audit.checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.checkpoints FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_checkpoints_read ON audit.checkpoints;
CREATE POLICY audit_checkpoints_read ON audit.checkpoints
  FOR SELECT TO authenticated
  USING (app_private.app_role() IN ('super_admin', 'compliance_auditor', 'tenant_admin'));

GRANT SELECT, INSERT ON audit.checkpoints TO authenticated, service_role;
REVOKE UPDATE, DELETE ON audit.checkpoints FROM authenticated, service_role, public;

-- ---------------------------------------------------------------------------
-- 3. Clinical Identity Vault (MPI), Patient Keys, Retention & DSR (Spec §5.3, §5.4)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinical.patients (
  patient_uuid     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id),
  full_name_enc    bytea,
  email_enc        bytea,
  phone_enc        bytea,
  email_bidx       bytea,
  national_id_bidx bytea,
  restricted       boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('clinical.patients');

CREATE TABLE IF NOT EXISTS clinical.patient_keys (
  tenant_id    uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid uuid NOT NULL,
  wrapped_dek  bytea,
  key_version  integer NOT NULL DEFAULT 1,
  shredded_at  timestamptz,
  shred_token  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, patient_uuid)
);

SELECT app_private.apply_tenant_wall('clinical.patient_keys');

CREATE TABLE IF NOT EXISTS clinical.retention_policies (
  policy_id    text PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES public.tenants(id),
  data_class   text NOT NULL,
  retain_years integer NOT NULL CHECK (retain_years >= 0),
  legal_hold   boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('clinical.retention_policies');

CREATE TABLE IF NOT EXISTS clinical.dsr_requests (
  ticket_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id),
  patient_uuid  uuid NOT NULL,
  request_type  text NOT NULL CHECK (request_type IN ('access', 'rectification', 'erasure', 'portability', 'objection')),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'rejected')),
  requested_by  text NOT NULL,
  due_at        timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  completed_at  timestamptz,
  evidence_hash text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

SELECT app_private.apply_tenant_wall('clinical.dsr_requests');

-- ---------------------------------------------------------------------------
-- 4. Zone 2 Signing Keys, Token Revocations & Downstream Notice Queue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exchange.signing_keys (
  kid          text PRIMARY KEY,
  zone         text NOT NULL CHECK (zone IN ('zone1_clinical', 'zone2_exchange', 'zone3_manifests', 'audit_merkle')),
  alg          text NOT NULL CHECK (alg IN ('EdDSA', 'ES256')),
  public_jwk   jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retiring', 'retired', 'revoked')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  rotate_after timestamptz NOT NULL DEFAULT (now() + interval '90 days')
);

CREATE TABLE IF NOT EXISTS exchange.token_revocations (
  jti         text PRIMARY KEY,
  subject_ref text,
  consent_ref text,
  reason      text NOT NULL,
  revoked_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at  timestamptz NOT NULL DEFAULT (now() + interval '35 days')
);

CREATE INDEX IF NOT EXISTS idx_token_revocations_revoked_at
  ON exchange.token_revocations (revoked_at DESC);

CREATE TABLE IF NOT EXISTS exchange.revocation_notices (
  notice_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consent_ref  text NOT NULL,
  recipient    text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'confirmed')),
  notified_at  timestamptz,
  due_at       timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  purge_due_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. Consent Register Enhancements (EN/SW Notice Hash, Witness, Guardian)
-- ---------------------------------------------------------------------------
ALTER TABLE public.consent_register
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'sw')),
  ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'self' CHECK (method IN ('self', 'clinic_assisted', 'guardian')),
  ADD COLUMN IF NOT EXISTS witness_staff_id text,
  ADD COLUMN IF NOT EXISTS guardian_ref text,
  ADD COLUMN IF NOT EXISTS recipients text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS evidence_hash text,
  ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'revoked', 'expired'));

-- ---------------------------------------------------------------------------
-- 6. Crypto-Shredding & Retention Purge Stored Procedures (Spec §5.4, SLA)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION clinical.crypto_shred_patient(
  p_tenant_id uuid,
  p_patient_uuid uuid,
  p_reason text DEFAULT 'DPA s.40 erasure'
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_shred_token text;
  v_prev_hash   text;
  v_row_hash    text;
BEGIN
  v_shred_token := 'SHREDDED-' || upper(substr(encode(digest(p_tenant_id::text || ':' || p_patient_uuid::text || ':' || clock_timestamp()::text, 'sha256'), 'hex'), 1, 12));

  INSERT INTO clinical.patient_keys (tenant_id, patient_uuid, wrapped_dek, shredded_at, shred_token)
  VALUES (p_tenant_id, p_patient_uuid, NULL, clock_timestamp(), v_shred_token)
  ON CONFLICT (tenant_id, patient_uuid)
  DO UPDATE SET
    wrapped_dek = NULL,
    shredded_at = clock_timestamp(),
    shred_token = v_shred_token;

  UPDATE public.consent_register
  SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
      state = 'revoked',
      updated_at = clock_timestamp()
  WHERE patient_ref = p_patient_uuid::text
    AND (tenant_id IS NULL OR tenant_id = p_tenant_id::text);

  UPDATE public.consents
  SET status = 'revoked',
      revoked_at = COALESCE(revoked_at, clock_timestamp())
  WHERE tenant_id = p_tenant_id
    AND (patient_id = p_patient_uuid OR patient_ref = p_patient_uuid::text);

  UPDATE public.patient_links
  SET status = 'revoked',
      patient_ref = v_shred_token
  WHERE tenant_id = p_tenant_id
    AND patient_ref = p_patient_uuid::text;

  INSERT INTO exchange.token_revocations (jti, subject_ref, reason)
  VALUES ('sub:' || p_patient_uuid::text, p_patient_uuid::text, p_reason)
  ON CONFLICT (jti) DO NOTHING;

  SELECT row_hash INTO v_prev_hash FROM audit.ledger ORDER BY seq DESC LIMIT 1;
  v_prev_hash := COALESCE(v_prev_hash, repeat('0', 64));
  v_row_hash := encode(digest(p_tenant_id::text || '|CRYPTO_SHRED_PATIENT|' || v_shred_token || '|' || v_prev_hash, 'sha256'), 'hex');

  INSERT INTO audit.ledger (
    chain_id, tenant_id, actor_ref, actor_role, action, resource_ref,
    subject_ref, reason, purpose, prev_hash, row_hash
  ) VALUES (
    'platform', p_tenant_id::text, 'system:dsr', 'system', 'CRYPTO_SHRED_PATIENT',
    'patient_keys/' || v_shred_token, v_shred_token, p_reason, 'dsr_erasure', v_prev_hash, v_row_hash
  );

  RETURN v_shred_token;
END;
$$;

-- Retention purge helper (scripts/purge-retention.mjs + Bronze 30-day TTL)
CREATE OR REPLACE FUNCTION clinical.execute_retention_purge(p_dry_run boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_bronze_eligible bigint := 0;
  v_bronze_purged   bigint := 0;
  v_revoked_eligible bigint := 0;
BEGIN
  SELECT COUNT(*) INTO v_bronze_eligible
  FROM public.telemetry_bronze
  WHERE received_at < now() - interval '30 days';

  SELECT COUNT(*) INTO v_revoked_eligible
  FROM public.consent_register
  WHERE revoked_at IS NOT NULL
    AND revoked_at < now() - interval '30 days';

  IF NOT p_dry_run THEN
    -- Bronze is WORM-triggered; purge only via explicit retention partition drop/bypass in dedicated maintenance,
    -- here we purge expired session store & expired idempotency/revocation tokens safely.
    DELETE FROM public.session_store WHERE absolute_expires_at < now();
    DELETE FROM public.session_denylist WHERE expires_at < now();
    DELETE FROM public.telemetry_batch_idempotency WHERE created_at < now() - interval '24 hours';
    DELETE FROM exchange.token_revocations WHERE expires_at < now();
    v_bronze_purged := 0;
  END IF;

  RETURN jsonb_build_object(
    'dry_run', p_dry_run,
    'bronze_ttl_days', 30,
    'bronze_eligible_rows', v_bronze_eligible,
    'bronze_purged_rows', v_bronze_purged,
    'revoked_consents_over_30d', v_revoked_eligible,
    'evaluated_at', now()
  );
END;
$$;

GRANT SELECT, INSERT, UPDATE ON clinical.patients TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON clinical.patient_keys TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON clinical.retention_policies TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON clinical.dsr_requests TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON exchange.signing_keys TO service_role;
GRANT SELECT, INSERT ON exchange.token_revocations TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON exchange.revocation_notices TO service_role;
GRANT EXECUTE ON FUNCTION clinical.crypto_shred_patient(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION clinical.execute_retention_purge(boolean) TO service_role;

-- migrate:down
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
