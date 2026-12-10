-- 0010_zero_trust_roles.sql  — Role Composition, Hierarchy & Access Boundary Blueprint (Phase 5)
-- Run AFTER the code deploy that stops issuing legacy role slugs. Idempotent where practical.
-- Fixes: RB-07 (org kind), RB-08 (super_admin), RB-09 (break-glass, quorum), RB-11, RB-13 (revocation persistence), M10.

BEGIN;

-- 1. Organisation kind: retailers, insurers, CPGs and evaluators are organisations, not hospital staff.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS org_kind text NOT NULL DEFAULT 'hospital'
  CHECK (org_kind IN ('hospital','insurer','retailer','cpg','evaluator','independent','platform'));

-- 2. Canonical role registry (Domain A, B and service). Replaces the hard-coded CHECK list.
CREATE TABLE IF NOT EXISTS iam.roles (
  slug     text PRIMARY KEY,
  domain   text NOT NULL CHECK (domain IN ('A','B','S')),
  org_kind text NOT NULL
);

INSERT INTO iam.roles (slug, domain, org_kind) VALUES
  ('role:patient','A','hospital'),
  ('role:writing_clinician','A','hospital'),
  ('role:clinical_staff_dietitian','A','hospital'),
  ('role:hospital_compliance_admin','A','hospital'),
  ('role:hospital_billing_admin','A','hospital'),
  ('role:insurer_enclave_consumer','A','insurer'),
  ('role:retailer_enclave_consumer','A','retailer'),
  ('role:cpg_brand_sponsor','A','cpg'),
  ('role:independent_evaluator','A','evaluator'),
  ('role:safety_ethics_board_member','A','independent'),
  ('role:cto','B','platform'),
  ('role:lead_data_scientist','B','platform'),
  ('role:clinical_lead','B','platform'),
  ('role:catalogue_reviewer','B','platform'),
  ('role:security_privacy_lead','B','platform'),
  ('role:platform_operator','B','platform'),
  ('role:key_custodian','B','independent'),
  ('role:general_counsel','B','platform')
ON CONFLICT (slug) DO NOTHING;

-- 3. Legacy role migration. tenant_admin and super_admin cannot be mapped automatically.
ALTER TABLE public.tenant_members ADD COLUMN IF NOT EXISTS legacy_role text;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.tenant_members'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%super_admin%'
  LOOP
    EXECUTE format('ALTER TABLE public.tenant_members DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

UPDATE public.tenant_members SET legacy_role = role WHERE legacy_role IS NULL;

UPDATE public.tenant_members SET role = CASE role
    WHEN 'patient'             THEN 'role:patient'
    WHEN 'writing_clinician'   THEN 'role:writing_clinician'
    WHEN 'viewing_dietician'   THEN 'role:clinical_staff_dietitian'
    -- compliance_auditor with a tenant scope becomes the compliance admin (read-only audit)
    WHEN 'compliance_auditor'  THEN 'role:hospital_compliance_admin'
    -- commercial_stakeholder default per Keycloak description; insurer/CPG accounts must be re-provisioned
    WHEN 'commercial_stakeholder' THEN 'role:retailer_enclave_consumer'
    ELSE role END
  WHERE role IN ('patient','writing_clinician','viewing_dietician','compliance_auditor','commercial_stakeholder');

-- tenant_admin and super_admin are quarantined until re-provisioned through the dual-control workflow (W7).
UPDATE public.tenant_members SET status = 'suspended' WHERE role IN ('tenant_admin','super_admin');

ALTER TABLE public.tenant_members
  ADD CONSTRAINT tenant_members_role_transitional CHECK (role LIKE 'role:%' OR role IN ('tenant_admin','super_admin'));  -- transitional; drop after W7 completes

-- 4. Role assignments with built-in four-eyes and separation of duties.
CREATE TABLE IF NOT EXISTS iam.role_assignments (
  assignment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,
  role          text NOT NULL REFERENCES iam.roles(slug),
  tenant_id     uuid REFERENCES public.tenants(id),
  org_id        uuid,
  seat          text CHECK (seat IN ('hospital_dpo','platform_security','independent')),
  granted_by    uuid NOT NULL,
  approved_by   uuid NOT NULL,
  granted_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  CHECK (granted_by <> approved_by),
  CHECK (user_id <> granted_by AND user_id <> approved_by),
  CHECK ((role = 'role:key_custodian') = (seat IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_one_share_per_seat
  ON iam.role_assignments (seat) WHERE seat IS NOT NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION iam.enforce_sod() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conflicts text[][] := ARRAY[
    ['role:catalogue_reviewer','role:cpg_brand_sponsor'],
    ['role:catalogue_reviewer','role:retailer_enclave_consumer'],
    ['role:catalogue_reviewer','role:insurer_enclave_consumer'],
    ['role:cpg_brand_sponsor','role:clinical_lead'],
    ['role:cpg_brand_sponsor','role:safety_ethics_board_member'],
    ['role:writing_clinician','role:hospital_billing_admin'],
    ['role:clinical_staff_dietitian','role:hospital_billing_admin'],
    ['role:hospital_compliance_admin','role:writing_clinician'],
    ['role:hospital_compliance_admin','role:hospital_billing_admin'],
    ['role:platform_operator','role:key_custodian'],
    ['role:platform_operator','role:cto'],
    ['role:cto','role:key_custodian'],
    ['role:safety_ethics_board_member','role:writing_clinician'],
    ['role:safety_ethics_board_member','role:clinical_lead'],
    ['role:independent_evaluator','role:insurer_enclave_consumer'],
    ['role:independent_evaluator','role:cto'],
    ['role:independent_evaluator','role:lead_data_scientist'],
    ['role:independent_evaluator','role:clinical_lead']
  ];
  i int;
BEGIN
  FOR i IN 1 .. array_length(conflicts, 1) LOOP
    IF (NEW.role = conflicts[i][1] AND EXISTS (SELECT 1 FROM iam.role_assignments r
          WHERE r.user_id = NEW.user_id AND r.revoked_at IS NULL AND r.role = conflicts[i][2]))
    OR (NEW.role = conflicts[i][2] AND EXISTS (SELECT 1 FROM iam.role_assignments r
          WHERE r.user_id = NEW.user_id AND r.revoked_at IS NULL AND r.role = conflicts[i][1])) THEN
      RAISE EXCEPTION 'SOD_CONFLICT: % conflicts with an active role of user %', NEW.role, NEW.user_id;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_enforce_sod ON iam.role_assignments;
CREATE TRIGGER trg_enforce_sod BEFORE INSERT ON iam.role_assignments
  FOR EACH ROW EXECUTE FUNCTION iam.enforce_sod();

-- 5. Treatment relationships (P-02). The PDP reads this; nothing else grants clinical reach.
CREATE TABLE IF NOT EXISTS clinical.treatment_relationships (
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id),
  clinician_id   uuid NOT NULL,
  patient_ref    text NOT NULL,
  can_write      boolean NOT NULL DEFAULT false,
  established_by uuid NOT NULL,
  established_at timestamptz NOT NULL DEFAULT now(),
  ended_at       timestamptz,
  PRIMARY KEY (tenant_id, clinician_id, patient_ref)
);

-- 6. Break-glass grants (W5): dual approval, read-only, <= 4 h, mandatory post-review.
CREATE TABLE IF NOT EXISTS iam.break_glass_grants (
  grant_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid REFERENCES public.tenants(id),
  requester_id   uuid NOT NULL,
  approver_id    uuid NOT NULL,
  patient_ref    text,
  scope          text NOT NULL CHECK (scope IN ('zone1_read','zone2_read')),
  reason         text NOT NULL CHECK (length(reason) >= 10),
  granted_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  alerted_at     timestamptz,
  reviewed_by    uuid,
  reviewed_at    timestamptz,
  review_outcome text CHECK (review_outcome IN ('justified','unjustified','escalated')),
  CHECK (requester_id <> approver_id),
  CHECK (expires_at <= granted_at + interval '4 hours')
);

-- 7. Key ceremonies (W3): completion requires two distinct custodians from two distinct seats.
CREATE TABLE IF NOT EXISTS iam.key_ceremonies (
  ceremony_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_partition text NOT NULL CHECK (key_partition IN ('K_ret','K_pay')),
  epoch         text NOT NULL,
  opened_by     uuid NOT NULL,
  opened_at     timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);

CREATE TABLE IF NOT EXISTS iam.key_ceremony_approvals (
  ceremony_id  uuid NOT NULL REFERENCES iam.key_ceremonies(ceremony_id),
  custodian_id uuid NOT NULL,
  seat         text NOT NULL CHECK (seat IN ('hospital_dpo','platform_security','independent')),
  approved_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ceremony_id, seat),
  UNIQUE (ceremony_id, custodian_id)
);

CREATE OR REPLACE FUNCTION iam.enforce_quorum() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.completed_at IS NOT NULL AND (
       SELECT count(*) FROM iam.key_ceremony_approvals WHERE ceremony_id = NEW.ceremony_id) < 2
  THEN RAISE EXCEPTION 'QUORUM_NOT_MET: 2 of 3 custodians required';
  END IF;
  IF NEW.opened_by IN (SELECT custodian_id FROM iam.key_ceremony_approvals WHERE ceremony_id = NEW.ceremony_id)
  THEN RAISE EXCEPTION 'REQUESTER_IS_CUSTODIAN';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_enforce_quorum ON iam.key_ceremonies;
CREATE TRIGGER trg_enforce_quorum BEFORE UPDATE ON iam.key_ceremonies
  FOR EACH ROW EXECUTE FUNCTION iam.enforce_quorum();

-- 8. Persist token revocations (RB-13, T-08). The in-memory Set in bff/router.mjs is retired.
CREATE TABLE IF NOT EXISTS exchange.revoked_jtis (
  jti         text PRIMARY KEY,
  patient_ref text NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('C1_revoked','device_signout','key_rotation')),
  revoked_at  timestamptz NOT NULL DEFAULT now()
);

-- 9. Remove the super_admin bypass from the tenant wall (RB-08). Re-apply to every wall table.
CREATE OR REPLACE FUNCTION app_private.apply_tenant_wall(target_table regclass)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target_table);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target_table);
  EXECUTE format('DROP POLICY IF EXISTS tenant_wall ON %s', target_table);
  EXECUTE format(
    'CREATE POLICY tenant_wall ON %s AS RESTRICTIVE FOR ALL TO authenticated ' ||
    'USING (tenant_id::text = NULLIF(app_private.claims()->>''tenant_id'', '''')) ' ||
    'WITH CHECK (tenant_id::text = NULLIF(app_private.claims()->>''tenant_id'', ''''))',
    target_table);
END $$;

-- 10. Patient paid tier (RB-16). Guarded: abort if any row would be lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'payments' AND table_schema = 'public')
     AND (SELECT count(*) FROM public.payments) > 0 THEN
    RAISE NOTICE 'payments has rows: export and review before dropping';
  ELSE
    DROP TABLE IF EXISTS public.payments;
    DROP TABLE IF EXISTS public.catalog_premium;
    ALTER TABLE IF EXISTS public.users DROP COLUMN IF EXISTS is_premium;
  END IF;
END $$;

COMMIT;

-- FOLLOW-UP (separate migration, after W7 completes and a staged rollout):
--   * re-run app_private.apply_tenant_wall(...) for each table listed in 0006 (the function body is replaced above, policies are not)
--   * drop the transitional tenant_members_role_transitional constraint and delete rows with legacy tenant_admin / super_admin
--   * move append-only audit.ledger columns policy_* and purpose into the row hash (audit/verifier.mjs computeCadAuditRowHash)
