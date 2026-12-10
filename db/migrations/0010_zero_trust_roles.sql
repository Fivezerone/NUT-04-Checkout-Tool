-- migrate:up
-- db/migrations/0010_zero_trust_roles.sql
-- Wave 3 T-3.2: Canonical 18 human + 11 svc:* role registry, four-eyes SoD assignments,
-- treatment relationships, tenant org_kind, and WORM v2 audit attestation columns.
-- References: ADR-015, RB-08, RB-10, RB-11, DD-1, DD-2, DD-7.

-- 1. Organization kind: insurers, retailers, CPGs, and evaluators are distinct org kinds.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS org_kind text NOT NULL DEFAULT 'hospital';

ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_org_kind_check;
ALTER TABLE public.tenants
  ADD CONSTRAINT tenants_org_kind_check
  CHECK (org_kind IN ('hospital', 'insurer', 'retailer', 'cpg', 'evaluator', 'independent', 'platform'));

-- 2. Authoritative role registry table (mirrors config/rbac/registry.json & db/seeds/001_rbac_roles_generated.sql).
CREATE TABLE IF NOT EXISTS iam.roles (
  role_slug        text PRIMARY KEY,
  kind             text NOT NULL CHECK (kind IN ('human', 'service')),
  domain           text NOT NULL CHECK (domain IN ('A', 'B', 'service')),
  default_org_kind text NOT NULL CHECK (default_org_kind IN ('hospital', 'insurer', 'retailer', 'cpg', 'evaluator', 'independent', 'platform')),
  mfa_required     boolean NOT NULL DEFAULT true,
  licence_required boolean NOT NULL DEFAULT false,
  description      text NOT NULL DEFAULT ''
);

INSERT INTO iam.roles (role_slug, kind, domain, default_org_kind, mfa_required, licence_required, description) VALUES
  ('role:patient', 'human', 'A', 'hospital', false, false, 'Patient / Shopper owning personal nutrition guidance and C1-C4 consents'),
  ('role:writing_clinician', 'human', 'A', 'hospital', true, true, 'Licensed prescribing clinician owning clinical limits, signatures, and peer cosign'),
  ('role:clinical_staff_dietitian', 'human', 'A', 'hospital', true, false, 'Clinical dietitian proposing dietary adaptations and logging care contacts without signing ceilings'),
  ('role:hospital_compliance_admin', 'human', 'A', 'hospital', true, false, 'Tenant-scoped hospital compliance & governance admin owning W7 staff proposals, DSRs, and audit review'),
  ('role:hospital_billing_admin', 'human', 'A', 'hospital', true, false, 'Tenant-scoped billing admin managing invoices, MPESA STK renewals, and verified care timelog exports'),
  ('role:insurer_enclave_consumer', 'human', 'A', 'insurer', true, false, 'Insurer external principal receiving non-adverse T4 outcome reports only'),
  ('role:retailer_enclave_consumer', 'human', 'A', 'retailer', true, false, 'Grocery retailer consumer accessing k>=20/orders>=10 fixed T5 insight templates and catalogue feed'),
  ('role:cpg_brand_sponsor', 'human', 'A', 'cpg', true, false, 'CPG brand sponsor submitting unverified products and sponsorship slots (subject to clinical veto)'),
  ('role:independent_evaluator', 'human', 'A', 'evaluator', true, false, 'Time-boxed external evaluator under signed evaluation protocol window'),
  ('role:safety_ethics_board_member', 'human', 'A', 'independent', true, false, 'Independent Clinical Safety & Ethics Board member reviewing safety events and Stage 1 rules'),
  ('role:cto', 'human', 'B', 'platform', true, false, 'Chief Technology Officer overseeing platform architecture, security posture, and governance approvals'),
  ('role:lead_data_scientist', 'human', 'B', 'platform', true, false, 'Platform data scientist proposing scoring policy weights and enclave report templates'),
  ('role:clinical_lead', 'human', 'B', 'platform', true, false, 'Platform Clinical Lead attesting KMPDC licences, approving guideline overrides, and vetoing unsafe sponsorships'),
  ('role:catalogue_reviewer', 'human', 'B', 'platform', true, false, 'Independent nutritional taxonomy reviewer verifying catalogue entries (walled off from commercial roles)'),
  ('role:security_privacy_lead', 'human', 'B', 'platform', true, false, 'Security & Privacy Lead owning DPIA, enclave releases, break-glass alerts, and platform audit oversight'),
  ('role:platform_operator', 'human', 'B', 'platform', true, false, 'Dual-control platform operator executing approved tenant/W7 admin mutations and initiating key ceremonies'),
  ('role:key_custodian', 'human', 'B', 'independent', true, false, 'Quorum key custodian (2-of-3 seats: hospital_dpo, platform_security, independent) approving HSM rotations'),
  ('role:general_counsel', 'human', 'B', 'platform', true, false, 'General Counsel handling statutory regulator requests (ODPC/DHA) and legal compliance reviews'),
  ('svc:token_exchange', 'service', 'service', 'platform', false, false, 'Zone 2 DPT exchange service'),
  ('svc:profile_signer', 'service', 'service', 'platform', false, false, 'Zone 2 profile signer service verifying clinical decision attestation'),
  ('svc:telemetry_gateway', 'service', 'service', 'platform', false, false, 'Zone 3 telemetry ingestion gateway'),
  ('svc:scoring', 'service', 'service', 'platform', false, false, 'Bounded scoring calibration service'),
  ('svc:enclave_hospital', 'service', 'service', 'platform', false, false, 'Zone 4 hospital digest builder service'),
  ('svc:enclave_payer', 'service', 'service', 'platform', false, false, 'Zone 4 payer enclave report builder'),
  ('svc:enclave_retail', 'service', 'service', 'platform', false, false, 'Zone 4 retail T5 enclave report builder'),
  ('svc:audit_writer', 'service', 'service', 'platform', false, false, 'WORM audit ledger writer'),
  ('svc:audit_anchor', 'service', 'service', 'platform', false, false, 'Merkle root anchorer'),
  ('svc:consent_pdp', 'service', 'service', 'platform', false, false, 'Consent register PDP'),
  ('svc:catalogue_signer', 'service', 'service', 'platform', false, false, 'Verified nutritional catalogue signer')
ON CONFLICT (role_slug) DO UPDATE SET
  kind = EXCLUDED.kind,
  domain = EXCLUDED.domain,
  default_org_kind = EXCLUDED.default_org_kind,
  mfa_required = EXCLUDED.mfa_required,
  licence_required = EXCLUDED.licence_required,
  description = EXCLUDED.description;

-- 3. Expand & migrate public.tenant_members safely (SHIM-05 transitional constraint for Wave 3/4).
ALTER TABLE public.tenant_members ADD COLUMN IF NOT EXISTS legacy_role text;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.tenant_members'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%super_admin%' OR conname = 'tenant_members_role_check')
  LOOP
    EXECUTE format('ALTER TABLE public.tenant_members DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

UPDATE public.tenant_members SET legacy_role = role WHERE legacy_role IS NULL;

UPDATE public.tenant_members
SET role = CASE role
  WHEN 'patient' THEN 'role:patient'
  WHEN 'writing_clinician' THEN 'role:writing_clinician'
  WHEN 'viewing_dietician' THEN 'role:clinical_staff_dietitian'
  WHEN 'compliance_auditor' THEN 'role:hospital_compliance_admin'
  WHEN 'commercial_stakeholder' THEN 'role:retailer_enclave_consumer'
  ELSE role
END
WHERE role IN ('patient', 'writing_clinician', 'viewing_dietician', 'compliance_auditor', 'commercial_stakeholder');

-- Quarantine legacy super_admin & tenant_admin until re-provisioned via W7 (DD-1 / DD-7 / RB-08).
UPDATE public.tenant_members
SET status = 'suspended'
WHERE role IN ('tenant_admin', 'super_admin')
  AND status <> 'revoked';

ALTER TABLE public.tenant_members
  ADD CONSTRAINT tenant_members_role_transitional
  CHECK (role LIKE 'role:%' OR role IN ('tenant_admin', 'super_admin'));

-- 4. Role assignments table with dual-control W7 approvals, KMPDC attestation (DD-2) & SoD trigger (18 pairs).
CREATE TABLE IF NOT EXISTS iam.role_assignments (
  assignment_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL,
  role                text NOT NULL REFERENCES iam.roles(role_slug),
  tenant_id           uuid REFERENCES public.tenants(id),
  org_id              uuid,
  seat                text CHECK (seat IN ('hospital_dpo', 'platform_security', 'independent')),
  granted_by          uuid NOT NULL,
  approved_by         uuid NOT NULL,
  licence_attested_by uuid,
  granted_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz,
  revoked_at          timestamptz,
  CHECK (granted_by <> approved_by),
  CHECK (user_id <> granted_by AND user_id <> approved_by),
  CHECK ((role = 'role:key_custodian') = (seat IS NOT NULL)),
  CHECK (role <> 'role:writing_clinician' OR licence_attested_by IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_one_share_per_seat
  ON iam.role_assignments (seat) WHERE seat IS NOT NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION iam.enforce_sod()
RETURNS trigger
LANGUAGE plpgsql
AS $$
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
  IF NEW.revoked_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  FOR i IN 1..array_length(conflicts, 1) LOOP
    IF (NEW.role = conflicts[i][1] AND EXISTS (
         SELECT 1 FROM iam.role_assignments r
         WHERE r.user_id = NEW.user_id AND r.revoked_at IS NULL AND r.role = conflicts[i][2]
       ))
    OR (NEW.role = conflicts[i][2] AND EXISTS (
         SELECT 1 FROM iam.role_assignments r
         WHERE r.user_id = NEW.user_id AND r.revoked_at IS NULL AND r.role = conflicts[i][1]
       )) THEN
      RAISE EXCEPTION 'SOD_CONFLICT: % conflicts with an active role of user %', NEW.role, NEW.user_id;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_sod ON iam.role_assignments;
CREATE TRIGGER trg_enforce_sod
  BEFORE INSERT OR UPDATE ON iam.role_assignments
  FOR EACH ROW EXECUTE FUNCTION iam.enforce_sod();

-- 5. Treatment relationships (P-02: authoritative active/can_write care binding).
CREATE TABLE IF NOT EXISTS clinical.treatment_relationships (
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  clinician_id   uuid NOT NULL,
  patient_ref    text NOT NULL,
  can_write      boolean NOT NULL DEFAULT false,
  established_by uuid NOT NULL,
  established_at timestamptz NOT NULL DEFAULT now(),
  ended_at       timestamptz,
  PRIMARY KEY (tenant_id, clinician_id, patient_ref)
);

-- 6. Extend audit.ledger with WORM v2 policy attestation columns (non-destructive; v1 rows untouched).
ALTER TABLE audit.ledger
  ADD COLUMN IF NOT EXISTS hash_version int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS policy_ver text,
  ADD COLUMN IF NOT EXISTS policy_rule text,
  ADD COLUMN IF NOT EXISTS policy_decision text,
  ADD COLUMN IF NOT EXISTS purpose text,
  ADD COLUMN IF NOT EXISTS session_id text,
  ADD COLUMN IF NOT EXISTS mutation_type text,
  ADD COLUMN IF NOT EXISTS resource_type text,
  ADD COLUMN IF NOT EXISTS resource_id text,
  ADD COLUMN IF NOT EXISTS subject_ref text;

-- migrate:down
ALTER TABLE audit.ledger
  DROP COLUMN IF EXISTS subject_ref,
  DROP COLUMN IF EXISTS resource_id,
  DROP COLUMN IF EXISTS resource_type,
  DROP COLUMN IF EXISTS mutation_type,
  DROP COLUMN IF EXISTS session_id,
  DROP COLUMN IF EXISTS purpose,
  DROP COLUMN IF EXISTS policy_decision,
  DROP COLUMN IF EXISTS policy_rule,
  DROP COLUMN IF EXISTS policy_ver,
  DROP COLUMN IF EXISTS hash_version;

DROP TABLE IF EXISTS clinical.treatment_relationships CASCADE;
DROP TRIGGER IF EXISTS trg_enforce_sod ON iam.role_assignments;
DROP FUNCTION IF EXISTS iam.enforce_sod();
DROP TABLE IF EXISTS iam.role_assignments CASCADE;

ALTER TABLE public.tenant_members DROP CONSTRAINT IF EXISTS tenant_members_role_transitional;
UPDATE public.tenant_members
SET role = legacy_role
WHERE legacy_role IS NOT NULL
  AND legacy_role IN ('super_admin', 'compliance_auditor', 'tenant_admin', 'writing_clinician', 'viewing_dietician', 'commercial_stakeholder', 'patient');
ALTER TABLE public.tenant_members DROP COLUMN IF EXISTS legacy_role;
ALTER TABLE public.tenant_members
  ADD CONSTRAINT tenant_members_role_check
  CHECK (role IN ('super_admin','compliance_auditor','tenant_admin','writing_clinician','viewing_dietician','commercial_stakeholder','patient'));

DROP TABLE IF EXISTS iam.roles CASCADE;
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_org_kind_check;
ALTER TABLE public.tenants DROP COLUMN IF EXISTS org_kind;
