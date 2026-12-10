-- migrate:up
-- db/migrations/0012_enclave_breakglass_quorum_persistence.sql
-- Wave 4 T-4.2: Break-glass dual-approved grants (DD-4), 2-of-3 quorum key ceremonies (RB-09),
-- persistent exchange revoked JTIs (RB-13), commercial catalogue dual-reviewer & veto gates (DD-3/DD-8),
-- care timelog integrity (P-16), and session org_kind persistence.

-- 1. Break-glass grants (W5, DD-4, P-18): dual approval, read-only, <= 4h, mandatory 24h post-review.
CREATE TABLE IF NOT EXISTS iam.break_glass_grants (
  grant_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid REFERENCES public.tenants(id),
  requester_id   text NOT NULL,
  approver_id    text,
  patient_ref    text,
  scope          text NOT NULL CHECK (scope IN ('zone1_read', 'zone2_read')),
  reason         text NOT NULL CHECK (length(reason) >= 10),
  ttl_seconds    integer NOT NULL CHECK (ttl_seconds >= 60 AND ttl_seconds <= 14400),
  status         text NOT NULL DEFAULT 'pending_approval'
                   CHECK (status IN ('pending_approval', 'active', 'expired', 'revoked', 'reviewed')),
  granted_at     timestamptz,
  expires_at     timestamptz,
  alerted_at     timestamptz,
  reviewed_by    text,
  reviewed_at    timestamptz,
  review_outcome text CHECK (review_outcome IN ('justified', 'unjustified', 'escalated')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (approver_id IS NULL OR requester_id <> approver_id),
  CHECK (expires_at IS NULL OR granted_at IS NULL OR expires_at <= granted_at + interval '4 hours')
);

ALTER TABLE iam.break_glass_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.break_glass_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS break_glass_grants_policy ON iam.break_glass_grants;
CREATE POLICY break_glass_grants_policy ON iam.break_glass_grants
  FOR ALL TO authenticated
  USING (
    tenant_id IS NULL
    OR tenant_id = app_private.tenant_id()
    OR app_private.app_role() IN ('role:security_privacy_lead', 'role:general_counsel', 'role:platform_operator', 'role:cto')
  );

-- 2. Key ceremonies (W3, RB-09, P-11): 2-of-3 distinct custodians across distinct seats.
CREATE TABLE IF NOT EXISTS iam.key_ceremonies (
  ceremony_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_partition text NOT NULL CHECK (key_partition IN ('K_ret', 'K_pay')),
  epoch         text NOT NULL,
  next_kid      text NOT NULL,
  opened_by     text NOT NULL,
  opened_at     timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);

CREATE TABLE IF NOT EXISTS iam.key_ceremony_approvals (
  ceremony_id  uuid NOT NULL REFERENCES iam.key_ceremonies(ceremony_id) ON DELETE CASCADE,
  custodian_id text NOT NULL,
  seat         text NOT NULL CHECK (seat IN ('hospital_dpo', 'platform_security', 'independent')),
  approved_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ceremony_id, seat),
  UNIQUE (ceremony_id, custodian_id)
);

CREATE OR REPLACE FUNCTION iam.enforce_quorum()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.completed_at IS NOT NULL AND (
    SELECT count(*) FROM iam.key_ceremony_approvals WHERE ceremony_id = NEW.ceremony_id
  ) < 2 THEN
    RAISE EXCEPTION 'QUORUM_NOT_MET: 2 of 3 custodians across distinct seats required';
  END IF;
  IF NEW.opened_by IN (
    SELECT custodian_id FROM iam.key_ceremony_approvals WHERE ceremony_id = NEW.ceremony_id
  ) THEN
    RAISE EXCEPTION 'REQUESTER_IS_CUSTODIAN: requester cannot approve own key ceremony';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_quorum ON iam.key_ceremonies;
CREATE TRIGGER trg_enforce_quorum
  BEFORE UPDATE ON iam.key_ceremonies
  FOR EACH ROW EXECUTE FUNCTION iam.enforce_quorum();

-- 3. Persistent revoked JTIs (RB-13, T-08). Retire in-memory _bffState.revokedJtis.
CREATE TABLE IF NOT EXISTS exchange.revoked_jtis (
  jti         text PRIMARY KEY,
  patient_ref text NOT NULL,
  consent_ref text,
  reason      text NOT NULL CHECK (reason IN ('c1_consent_revoked', 'device_signout', 'key_rotation')),
  revoked_at  timestamptz NOT NULL DEFAULT now()
);

-- 4. Commercial catalogue review (DD-8, P-12) & sponsorship slots with Clinical Lead veto (DD-3).
CREATE TABLE IF NOT EXISTS commercial.catalogue_entries (
  sku_id             text PRIMARY KEY,
  retailer_id        text NOT NULL,
  product_name       text NOT NULL,
  nutrition_fields   jsonb NOT NULL DEFAULT '{}'::jsonb,
  review_state       text NOT NULL DEFAULT 'UNVERIFIED'
                       CHECK (review_state IN ('UNVERIFIED', 'PENDING_SECOND_REVIEW', 'ESTIMATED', 'HIGH_CONFIDENCE')),
  submitted_by       text NOT NULL,
  reviewed_by_first  text,
  reviewed_by_second text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (
    review_state <> 'HIGH_CONFIDENCE'
    OR (reviewed_by_first IS NOT NULL AND reviewed_by_second IS NOT NULL AND reviewed_by_first <> reviewed_by_second)
  )
);

CREATE TABLE IF NOT EXISTS commercial.sponsorship_slots (
  slot_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku_id          text NOT NULL REFERENCES commercial.catalogue_entries(sku_id),
  sponsor_id      text NOT NULL,
  retailer_id     text NOT NULL,
  placement_type  text NOT NULL,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'vetoed')),
  vetoed_by       text,
  veto_reason     text,
  vetoed_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- 5. Server-side enclave cohort input stores (RB-07: eliminates caller-supplied cohort payloads).
CREATE TABLE IF NOT EXISTS gold.enclave_t4_cohort_inputs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_org_id   text NOT NULL,
  period_quarter text NOT NULL,
  records        jsonb NOT NULL DEFAULT '[]'::jsonb,
  prepared_by    text NOT NULL,
  approved_by    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payer_org_id, period_quarter)
);

CREATE TABLE IF NOT EXISTS gold.enclave_t5_category_inputs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id    text NOT NULL,
  window_key     text NOT NULL,
  category_stats jsonb NOT NULL DEFAULT '[]'::jsonb,
  prepared_by    text NOT NULL,
  approved_by    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (retailer_id, window_key)
);

-- 6. Care timelog billing integrity columns (P-16, RB-13) & session_store org_kind persistence.
ALTER TABLE clinical.care_logs
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'cad_clinician'
    CHECK (source <> 'patient_app_telemetry'),
  ADD COLUMN IF NOT EXISTS realtime_ts timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS note_type text NOT NULL DEFAULT 'consultation';

ALTER TABLE public.session_store
  ADD COLUMN IF NOT EXISTS org_kind text NOT NULL DEFAULT 'hospital',
  ADD COLUMN IF NOT EXISTS org_id text,
  ADD COLUMN IF NOT EXISTS roles text[] NOT NULL DEFAULT '{}';

-- migrate:down
ALTER TABLE public.session_store
  DROP COLUMN IF EXISTS roles,
  DROP COLUMN IF EXISTS org_id,
  DROP COLUMN IF EXISTS org_kind;

ALTER TABLE clinical.care_logs
  DROP COLUMN IF EXISTS note_type,
  DROP COLUMN IF EXISTS realtime_ts,
  DROP COLUMN IF EXISTS source;

DROP TABLE IF EXISTS gold.enclave_t5_category_inputs CASCADE;
DROP TABLE IF EXISTS gold.enclave_t4_cohort_inputs CASCADE;
DROP TABLE IF EXISTS commercial.sponsorship_slots CASCADE;
DROP TABLE IF EXISTS commercial.catalogue_entries CASCADE;
DROP TABLE IF EXISTS exchange.revoked_jtis CASCADE;
DROP TRIGGER IF EXISTS trg_enforce_quorum ON iam.key_ceremonies;
DROP FUNCTION IF EXISTS iam.enforce_quorum();
DROP TABLE IF EXISTS iam.key_ceremony_approvals CASCADE;
DROP TABLE IF EXISTS iam.key_ceremonies CASCADE;
DROP POLICY IF EXISTS break_glass_grants_policy ON iam.break_glass_grants;
DROP TABLE IF EXISTS iam.break_glass_grants CASCADE;
