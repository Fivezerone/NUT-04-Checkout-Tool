-- migrate:up
-- db/migrations/0005_cad_clinical_and_tenant_tables.sql
-- CAD Multi-Tenant Clinical, Billing, Linking & WORM Governance Schema
-- References: AGENTS.md Rules 4 & 5; ADR-008, ADR-010, ADR-012

-- ---------------------------------------------------------------------------
-- 1. Align tenant_members columns & status enum for CAD staff lifecycle
-- ---------------------------------------------------------------------------
ALTER TABLE public.tenant_members ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE public.tenant_members DROP CONSTRAINT IF EXISTS tenant_members_status_check;
ALTER TABLE public.tenant_members
  ADD CONSTRAINT tenant_members_status_check
  CHECK (status IN ('invited', 'active', 'suspended', 'deactivated', 'revoked'));

-- Allow super_admin / tenant_admin to manage tenant_members under RLS
DROP POLICY IF EXISTS tenant_members_admin_write ON public.tenant_members;
CREATE POLICY tenant_members_admin_write ON public.tenant_members
  FOR ALL TO authenticated
  USING (
    app_private.app_role() = 'super_admin'
    OR (
      tenant_id = app_private.tenant_id()
      AND app_private.app_role() = 'tenant_admin'
      AND role <> 'super_admin'
    )
  )
  WITH CHECK (
    app_private.app_role() = 'super_admin'
    OR (
      tenant_id = app_private.tenant_id()
      AND app_private.app_role() = 'tenant_admin'
      AND role <> 'super_admin'
    )
  );

DROP POLICY IF EXISTS tenant_update_admin ON public.tenants;
CREATE POLICY tenant_update_admin ON public.tenants
  FOR UPDATE TO authenticated
  USING (
    app_private.app_role() = 'super_admin'
    OR (id = app_private.tenant_id() AND app_private.app_role() = 'tenant_admin')
  )
  WITH CHECK (
    app_private.app_role() = 'super_admin'
    OR (id = app_private.tenant_id() AND app_private.app_role() = 'tenant_admin')
  );

-- ---------------------------------------------------------------------------
-- 2. Clinical WORM Ledger & Audit Ledger (Rule 5 / ADR-012)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinical.clinical_records (
  record_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id),
  subject_ref   text NOT NULL,
  clinician_id  uuid NOT NULL,
  record_type   text NOT NULL CHECK (record_type IN ('target_bundle', 'review_note', 'erasure_marker')),
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  recorded_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  prev_hash     text,
  row_hash      text NOT NULL
);

CREATE OR REPLACE FUNCTION clinical.prevent_clinical_records_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'clinical.clinical_records is append-only WORM storage; UPDATE and DELETE are prohibited';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_clinical_records_mutation ON clinical.clinical_records;
CREATE TRIGGER trg_prevent_clinical_records_mutation
  BEFORE UPDATE OR DELETE ON clinical.clinical_records
  FOR EACH ROW EXECUTE FUNCTION clinical.prevent_clinical_records_mutation();

ALTER TABLE clinical.clinical_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.clinical_records FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clinical_records_tenant_isolation ON clinical.clinical_records;
CREATE POLICY clinical_records_tenant_isolation ON clinical.clinical_records
  FOR SELECT TO authenticated
  USING (
    NULLIF(app_private.claims()->>'tenant_id', '')::uuid = tenant_id
    AND app_private.app_role() IN ('writing_clinician', 'viewing_dietician')
  );

DROP POLICY IF EXISTS clinical_records_clinician_insert ON clinical.clinical_records;
CREATE POLICY clinical_records_clinician_insert ON clinical.clinical_records
  FOR INSERT TO authenticated
  WITH CHECK (
    NULLIF(app_private.claims()->>'tenant_id', '')::uuid = tenant_id
    AND app_private.app_role() = 'writing_clinician'
  );

CREATE TABLE IF NOT EXISTS audit.ledger (
  seq          bigserial PRIMARY KEY,
  tenant_id    text NOT NULL,
  occurred_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_ref    text NOT NULL,
  actor_role   text NOT NULL,
  action       text NOT NULL,
  resource_ref text NOT NULL,
  reason       text NOT NULL,
  prev_hash    text NOT NULL,
  row_hash     text NOT NULL
);

CREATE OR REPLACE FUNCTION audit.prevent_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit.ledger is append-only WORM storage; UPDATE and DELETE are prohibited';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_ledger_mutation ON audit.ledger;
CREATE TRIGGER trg_prevent_audit_ledger_mutation
  BEFORE UPDATE OR DELETE ON audit.ledger
  FOR EACH ROW EXECUTE FUNCTION audit.prevent_ledger_mutation();

ALTER TABLE audit.ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.ledger FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_ledger_read ON audit.ledger;
CREATE POLICY audit_ledger_read ON audit.ledger
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')
    AND app_private.app_role() IN ('tenant_admin', 'compliance_auditor', 'writing_clinician')
    OR app_private.app_role() IN ('super_admin', 'compliance_auditor')
  );

-- ---------------------------------------------------------------------------
-- 3. CAD Patient Targets, Health Modes, Links & Consents (PostgREST + BFF)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patient_targets (
  target_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id),
  version       int NOT NULL DEFAULT 1,
  supersedes    uuid,
  scope         text NOT NULL CHECK (scope IN ('platform', 'tenant', 'cohort', 'patient')),
  subject_ref   text,
  nutrient_code text NOT NULL,
  unit          text NOT NULL CHECK (unit IN ('mg', 'g', 'kcal', 'kJ')),
  basis         text NOT NULL CHECK (basis IN ('per_100g', 'per_100ml', 'per_serving', 'per_item', 'per_cart', 'per_day')),
  comparator    text NOT NULL CHECK (comparator IN ('lt', 'lte', 'gt', 'gte', 'between')),
  value         double precision NOT NULL,
  value_max     double precision,
  severity      text NOT NULL CHECK (severity IN ('info', 'caution', 'critical')),
  valid_from    date NOT NULL DEFAULT CURRENT_DATE,
  valid_to      date,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'pending_cosign', 'active', 'suspended', 'revoked', 'expired')),
  set_by        text NOT NULL,
  cosigned_by   text,
  evidence_ref  text,
  reason        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_patient_targets_tenant ON public.patient_targets (tenant_id, created_at DESC);

ALTER TABLE public.patient_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_targets FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS patient_targets_select ON public.patient_targets;
CREATE POLICY patient_targets_select ON public.patient_targets
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('writing_clinician', 'viewing_dietician', 'tenant_admin', 'patient')
  );

DROP POLICY IF EXISTS patient_targets_write ON public.patient_targets;
CREATE POLICY patient_targets_write ON public.patient_targets
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() = 'writing_clinician'
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() = 'writing_clinician'
  );

CREATE TABLE IF NOT EXISTS public.health_modes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id),
  code        text NOT NULL,
  name        text NOT NULL,
  version     int NOT NULL DEFAULT 1,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'retired')),
  description text NOT NULL DEFAULT '',
  rules       jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code, version)
);

ALTER TABLE public.health_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_modes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS health_modes_read ON public.health_modes;
CREATE POLICY health_modes_read ON public.health_modes
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('writing_clinician', 'viewing_dietician', 'tenant_admin')
  );

DROP POLICY IF EXISTS health_modes_write ON public.health_modes;
CREATE POLICY health_modes_write ON public.health_modes
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('writing_clinician', 'tenant_admin')
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('writing_clinician', 'tenant_admin')
  );

CREATE TABLE IF NOT EXISTS public.patient_links (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id),
  code           text UNIQUE NOT NULL,
  patient_ref    text NOT NULL DEFAULT 'Pending Confirmation',
  clinician_id   text NOT NULL,
  clinician_name text NOT NULL,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'expired', 'revoked')),
  expires_at     timestamptz NOT NULL,
  confirmed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.patient_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_links FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS patient_links_rw ON public.patient_links;
CREATE POLICY patient_links_rw ON public.patient_links
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('writing_clinician', 'viewing_dietician', 'tenant_admin', 'compliance_auditor')
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('writing_clinician', 'tenant_admin')
  );

CREATE TABLE IF NOT EXISTS public.consents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES public.tenants(id),
  patient_id      uuid,
  patient_ref     text NOT NULL,
  purpose         text NOT NULL CHECK (purpose IN ('clinician_link', 'purchase_timeline', 'diary', 'de_identified_aggregates')),
  consent_version text NOT NULL DEFAULT '2.0',
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'pending')),
  granted_at      timestamptz DEFAULT now(),
  revoked_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS consents_rw ON public.consents;
CREATE POLICY consents_rw ON public.consents
  FOR ALL TO authenticated
  USING (
    patient_id = app_private.uid()
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() IN ('writing_clinician', 'viewing_dietician', 'tenant_admin', 'compliance_auditor')
    )
  )
  WITH CHECK (
    patient_id = app_private.uid()
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() = 'writing_clinician'
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Tenant Billing, Subscriptions & k-Anonymous Commercial Aggregates
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenant_subscriptions (
  tenant_id          uuid PRIMARY KEY REFERENCES public.tenants(id),
  plan               text NOT NULL DEFAULT 'clinic_monthly' CHECK (plan IN ('clinic_monthly', 'clinic_quarterly', 'clinic_annual')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'suspended', 'cancelled')),
  grace_days_left    int NOT NULL DEFAULT 0,
  current_period_end timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_subscriptions_policy ON public.tenant_subscriptions;
CREATE POLICY tenant_subscriptions_policy ON public.tenant_subscriptions
  FOR ALL TO authenticated
  USING (
    app_private.app_role() = 'super_admin'
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() IN ('tenant_admin', 'compliance_auditor')
    )
  )
  WITH CHECK (
    app_private.app_role() = 'super_admin'
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() = 'tenant_admin'
    )
  );

CREATE TABLE IF NOT EXISTS public.invoices (
  id         text PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES public.tenants(id),
  period     text NOT NULL,
  amount_kes numeric(12,2) NOT NULL,
  status     text NOT NULL CHECK (status IN ('paid', 'pending', 'failed')),
  receipt    text NOT NULL,
  method     text NOT NULL DEFAULT 'mpesa_stk',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invoices_policy ON public.invoices;
CREATE POLICY invoices_policy ON public.invoices
  FOR SELECT TO authenticated
  USING (
    app_private.app_role() = 'super_admin'
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() = 'tenant_admin'
    )
  );

CREATE OR REPLACE VIEW public.commercial_category_aggregates AS
SELECT
  t.id AS tenant_id,
  tb.retailer,
  COUNT(*)::int AS cohort_count,
  ROUND(100.0 * COUNT(*) FILTER (WHERE COALESCE(tb.payload->>'grade', '') IN ('A', 'B')) / GREATEST(COUNT(*), 1), 1) AS adherence_pct,
  ROUND(100.0 * COUNT(*) FILTER (WHERE COALESCE(tb.payload->>'grade', '') = '') / GREATEST(COUNT(*), 1), 1) AS unscored_share_pct
FROM public.tenants t
LEFT JOIN public.consent_register cr
  ON cr.tenant_id = t.id::text
  AND cr.purpose = 'C4'
  AND cr.revoked_at IS NULL
LEFT JOIN public.telemetry_bronze tb
  ON tb.consent_ref = cr.consent_ref
GROUP BY t.id, t.config, tb.retailer
HAVING COUNT(*) >= GREATEST(COALESCE((t.config->>'small_cell_k')::int, 5), 3);

-- Grants for authenticated & service_role
GRANT USAGE ON SCHEMA clinical, audit TO authenticated, service_role;
GRANT SELECT, INSERT ON clinical.clinical_records TO authenticated, service_role;
GRANT SELECT, INSERT ON audit.ledger TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.patient_targets TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.health_modes TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.patient_links TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.consents TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.tenant_subscriptions TO authenticated, service_role;
GRANT SELECT, INSERT ON public.invoices TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.tenants TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_members TO authenticated, service_role;
GRANT SELECT ON public.commercial_category_aggregates TO authenticated, service_role;

-- migrate:down
DROP VIEW IF EXISTS public.commercial_category_aggregates CASCADE;
DROP TABLE IF EXISTS public.invoices CASCADE;
DROP TABLE IF EXISTS public.tenant_subscriptions CASCADE;
DROP TABLE IF EXISTS public.consents CASCADE;
DROP TABLE IF EXISTS public.patient_links CASCADE;
DROP TABLE IF EXISTS public.health_modes CASCADE;
DROP TABLE IF EXISTS public.patient_targets CASCADE;
DROP TRIGGER IF EXISTS trg_prevent_audit_ledger_mutation ON audit.ledger;
DROP FUNCTION IF EXISTS audit.prevent_ledger_mutation();
DROP TABLE IF EXISTS audit.ledger CASCADE;
DROP TRIGGER IF EXISTS trg_prevent_clinical_records_mutation ON clinical.clinical_records;
DROP FUNCTION IF EXISTS clinical.prevent_clinical_records_mutation();
DROP TABLE IF EXISTS clinical.clinical_records CASCADE;
