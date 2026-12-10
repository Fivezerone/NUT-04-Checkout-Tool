-- migrate:up
-- db/migrations/0011_rls_rewrite_and_quarantine.sql
-- Wave 3 T-3.2 (RB-08): Remove super_admin RLS bypass everywhere, re-apply apply_tenant_wall
-- to all 17 multi-tenant clinical/gold tables, and rewrite legacy RLS policies to canonical role:* slugs.

-- 1. Remove super_admin bypass from app_private.apply_tenant_wall.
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
    'USING (tenant_id::text = NULLIF(app_private.claims()->>''tenant_id'', '''')) ' ||
    'WITH CHECK (tenant_id::text = NULLIF(app_private.claims()->>''tenant_id'', ''''))',
    target_table
  );
END;
$$;

-- 2. Re-apply tenant_wall across every table protected in 0006/0007/0008 + treatment_relationships.
SELECT app_private.apply_tenant_wall('clinical.patients');
SELECT app_private.apply_tenant_wall('clinical.patient_keys');
SELECT app_private.apply_tenant_wall('clinical.retention_policies');
SELECT app_private.apply_tenant_wall('clinical.dsr_requests');
SELECT app_private.apply_tenant_wall('clinical.nutrition_profiles');
SELECT app_private.apply_tenant_wall('clinical.outcome_records');
SELECT app_private.apply_tenant_wall('clinical.medication_interactions');
SELECT app_private.apply_tenant_wall('clinical.care_logs');
SELECT app_private.apply_tenant_wall('clinical.treatment_relationships');
SELECT app_private.apply_tenant_wall('gold.weekly_adherence');
SELECT app_private.apply_tenant_wall('gold.nutrient_variances');
SELECT app_private.apply_tenant_wall('gold.item_contributions');
SELECT app_private.apply_tenant_wall('gold.adaptation_proposals');
SELECT app_private.apply_tenant_wall('gold.shadow_divergence_logs');
SELECT app_private.apply_tenant_wall('gold.hospital_digests');
SELECT app_private.apply_tenant_wall('gold.segments');
SELECT app_private.apply_tenant_wall('gold.predictive_scores');

-- Explicit treatment relationships policy
ALTER TABLE clinical.treatment_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.treatment_relationships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS treatment_relationships_rw ON clinical.treatment_relationships;
CREATE POLICY treatment_relationships_rw ON clinical.treatment_relationships
  FOR ALL TO authenticated
  USING (
    tenant_id = app_private.tenant_id()
    AND (
      clinician_id = app_private.uid()
      OR app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian', 'role:clinical_lead', 'role:hospital_compliance_admin')
    )
  )
  WITH CHECK (
    tenant_id = app_private.tenant_id()
    AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_lead', 'role:hospital_compliance_admin')
  );

-- 3. Rewrite legacy RLS policies to canonical role:* slugs (zero super_admin bypass; DD-7 compliance/billing split).
DROP POLICY IF EXISTS tenant_isolation_tenants ON public.tenants;
CREATE POLICY tenant_isolation_tenants ON public.tenants
  FOR SELECT TO authenticated
  USING (
    id = app_private.tenant_id()
    OR app_private.app_role() IN ('role:platform_operator', 'role:cto', 'role:security_privacy_lead')
  );

DROP POLICY IF EXISTS tenant_update_admin ON public.tenants;
CREATE POLICY tenant_update_admin ON public.tenants
  FOR UPDATE TO authenticated
  USING (
    app_private.app_role() IN ('role:platform_operator', 'role:cto')
    OR (id = app_private.tenant_id() AND app_private.app_role() = 'role:hospital_compliance_admin')
  )
  WITH CHECK (
    app_private.app_role() IN ('role:platform_operator', 'role:cto')
    OR (id = app_private.tenant_id() AND app_private.app_role() = 'role:hospital_compliance_admin')
  );

DROP POLICY IF EXISTS tenant_isolation_members ON public.tenant_members;
CREATE POLICY tenant_isolation_members ON public.tenant_members
  FOR SELECT TO authenticated
  USING (
    tenant_id = app_private.tenant_id()
    OR user_id = app_private.uid()
    OR app_private.app_role() IN ('role:platform_operator', 'role:security_privacy_lead')
  );

DROP POLICY IF EXISTS tenant_members_admin_write ON public.tenant_members;
CREATE POLICY tenant_members_admin_write ON public.tenant_members
  FOR ALL TO authenticated
  USING (
    app_private.app_role() = 'role:platform_operator'
    OR (
      tenant_id = app_private.tenant_id()
      AND app_private.app_role() = 'role:hospital_compliance_admin'
      AND role <> 'role:platform_operator'
    )
  )
  WITH CHECK (
    app_private.app_role() = 'role:platform_operator'
    OR (
      tenant_id = app_private.tenant_id()
      AND app_private.app_role() = 'role:hospital_compliance_admin'
      AND role <> 'role:platform_operator'
    )
  );

DROP POLICY IF EXISTS tenant_isolation_audit ON public.audit_log;
CREATE POLICY tenant_isolation_audit ON public.audit_log
  FOR SELECT TO authenticated
  USING (
    (
      tenant_id = app_private.tenant_id()
      AND app_private.app_role() IN ('role:hospital_compliance_admin', 'role:writing_clinician', 'role:clinical_staff_dietitian')
    )
    OR app_private.app_role() IN ('role:security_privacy_lead', 'role:general_counsel', 'role:platform_operator', 'role:cto', 'role:safety_ethics_board_member', 'role:independent_evaluator')
  );

DROP POLICY IF EXISTS tenant_isolation_users ON public.users;
CREATE POLICY tenant_isolation_users ON public.users
  FOR SELECT TO authenticated
  USING (
    id = app_private.uid()
    OR (
      tenant_id IS NOT NULL
      AND tenant_id = app_private.tenant_id()
      AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian')
    )
  );

DROP POLICY IF EXISTS tenant_isolation_payments ON public.payments;
CREATE POLICY tenant_isolation_payments ON public.payments
  FOR SELECT TO authenticated
  USING (
    user_id = app_private.uid()
    OR (
      tenant_id IS NOT NULL
      AND tenant_id = app_private.tenant_id()
      AND app_private.app_role() IN ('role:hospital_billing_admin', 'role:hospital_compliance_admin')
    )
  );

DROP POLICY IF EXISTS stream_events_tenant_isolation ON public.stream_events;
CREATE POLICY stream_events_tenant_isolation ON public.stream_events
  FOR SELECT
  USING (
    tenant_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb->>'tenant_id', '')
  );

DROP POLICY IF EXISTS clinical_records_tenant_isolation ON clinical.clinical_records;
CREATE POLICY clinical_records_tenant_isolation ON clinical.clinical_records
  FOR SELECT TO authenticated
  USING (
    NULLIF(app_private.claims()->>'tenant_id', '')::uuid = tenant_id
    AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian')
  );

DROP POLICY IF EXISTS clinical_records_clinician_insert ON clinical.clinical_records;
CREATE POLICY clinical_records_clinician_insert ON clinical.clinical_records
  FOR INSERT TO authenticated
  WITH CHECK (
    NULLIF(app_private.claims()->>'tenant_id', '')::uuid = tenant_id
    AND app_private.app_role() = 'role:writing_clinician'
  );

DROP POLICY IF EXISTS audit_ledger_read ON audit.ledger;
CREATE POLICY audit_ledger_read ON audit.ledger
  FOR SELECT TO authenticated
  USING (
    (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')
      AND app_private.app_role() IN ('role:hospital_compliance_admin', 'role:writing_clinician', 'role:clinical_staff_dietitian')
    )
    OR app_private.app_role() IN ('role:security_privacy_lead', 'role:general_counsel', 'role:platform_operator', 'role:cto', 'role:safety_ethics_board_member', 'role:independent_evaluator')
  );

DROP POLICY IF EXISTS audit_checkpoints_read ON audit.checkpoints;
CREATE POLICY audit_checkpoints_read ON audit.checkpoints
  FOR SELECT TO authenticated
  USING (
    app_private.app_role() IN ('role:hospital_compliance_admin', 'role:security_privacy_lead', 'role:general_counsel', 'role:platform_operator', 'role:cto')
  );

DROP POLICY IF EXISTS patient_targets_select ON public.patient_targets;
CREATE POLICY patient_targets_select ON public.patient_targets
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND (
      app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian')
      OR (app_private.app_role() = 'role:patient' AND subject_ref = NULLIF(app_private.claims()->>'sub', ''))
    )
  );

DROP POLICY IF EXISTS patient_targets_write ON public.patient_targets;
CREATE POLICY patient_targets_write ON public.patient_targets
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() = 'role:writing_clinician'
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() = 'role:writing_clinician'
  );

DROP POLICY IF EXISTS health_modes_read ON public.health_modes;
CREATE POLICY health_modes_read ON public.health_modes
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian', 'role:clinical_lead')
  );

DROP POLICY IF EXISTS health_modes_write ON public.health_modes;
CREATE POLICY health_modes_write ON public.health_modes
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_lead')
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_lead')
  );

DROP POLICY IF EXISTS patient_links_rw ON public.patient_links;
CREATE POLICY patient_links_rw ON public.patient_links
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian', 'role:hospital_compliance_admin')
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() = 'role:writing_clinician'
  );

DROP POLICY IF EXISTS consents_rw ON public.consents;
CREATE POLICY consents_rw ON public.consents
  FOR ALL TO authenticated
  USING (
    patient_id = app_private.uid()
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() IN ('role:writing_clinician', 'role:clinical_staff_dietitian', 'role:hospital_compliance_admin')
    )
  )
  WITH CHECK (
    patient_id = app_private.uid()
    OR (
      tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
      AND app_private.app_role() = 'role:writing_clinician'
    )
  );

DROP POLICY IF EXISTS tenant_subscriptions_policy ON public.tenant_subscriptions;
CREATE POLICY tenant_subscriptions_policy ON public.tenant_subscriptions
  FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('role:hospital_billing_admin', 'role:hospital_compliance_admin')
  )
  WITH CHECK (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() = 'role:hospital_billing_admin'
  );

DROP POLICY IF EXISTS invoices_policy ON public.invoices;
CREATE POLICY invoices_policy ON public.invoices
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(app_private.claims()->>'tenant_id', '')::uuid
    AND app_private.app_role() IN ('role:hospital_billing_admin', 'role:hospital_compliance_admin')
  );

-- migrate:down
DROP POLICY IF EXISTS treatment_relationships_rw ON clinical.treatment_relationships;

-- Restore legacy 0006 apply_tenant_wall definition on rollback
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
