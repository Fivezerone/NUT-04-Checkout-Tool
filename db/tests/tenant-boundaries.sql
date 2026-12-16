BEGIN;
DO $$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'clinical.pipeline_runs',
    'clinical.policy_reviews',
    'clinical.profile_revisions',
    'clinical.purchase_revisions',
    'clinical.revision_outbox',
    'commercial.evaluation_runs',
    'commercial.price_observations',
    'commercial.product_versions',
    'commercial.release_approvals',
    'commercial.release_artifacts',
    'commercial.statement_entries',
    'exchange.cart_events',
    'exchange.device_grants'
  ] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=relation::regclass AND relrowsecurity AND relforcerowsecurity)
       OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=relation::regclass
         AND polqual IS NOT NULL AND polwithcheck IS NOT NULL) THEN
      RAISE EXCEPTION 'Missing isolation on %', relation;
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('zone1_clinical_rw','zone2_exchange_rw','zone3_commercial_rw')
    AND (rolsuper OR rolbypassrls OR rolcanlogin)) THEN
    RAISE EXCEPTION 'Zone role has excessive privileges';
  END IF;
  IF has_table_privilege('zone3_commercial_rw','clinical.profile_revisions','SELECT')
     OR has_table_privilege('zone1_clinical_rw','clinical.revision_outbox','UPDATE')
     OR has_table_privilege('zone2_exchange_rw','exchange.cart_events','DELETE') THEN
    RAISE EXCEPTION 'Cross-zone or mutable evidence grant';
  END IF;
END $$;

SELECT gen_random_uuid() AS first, gen_random_uuid() AS second, gen_random_uuid() AS subject \gset
INSERT INTO public.tenants(id, name, slug) VALUES
  (:'first','Fixture A',:'first'), (:'second','Fixture B',:'second');
SET LOCAL ROLE zone1_clinical_rw;
SELECT set_config('request.jwt.claims', json_build_object('tenant_id', :'first')::text, true);
INSERT INTO clinical.revision_outbox(tenant_id,subject_ref,kind,source_id,payload)
  VALUES (:'first', :'subject', 'outcome', 'source', '{}');
SELECT set_config('request.jwt.claims', json_build_object('tenant_id', :'second')::text, true);
SELECT set_config('test.first', :'first', true);
DO $$
BEGIN
  IF EXISTS (SELECT FROM clinical.revision_outbox) THEN RAISE EXCEPTION 'Cross-tenant read'; END IF;
  BEGIN
    INSERT INTO clinical.revision_outbox(tenant_id,subject_ref,kind,source_id,payload)
      VALUES (current_setting('test.first')::uuid, gen_random_uuid()::text, 'outcome', 'other', '{}');
    RAISE EXCEPTION 'Cross-tenant insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
INSERT INTO clinical.revision_outbox(tenant_id,subject_ref,kind,source_id,payload)
  VALUES (:'second', :'subject', 'outcome', 'source', '{}');
SELECT set_config('request.jwt.claims','{}',true);
DO $$
BEGIN
  IF EXISTS (SELECT FROM clinical.revision_outbox) THEN RAISE EXCEPTION 'Unscoped read'; END IF;
END $$;
ROLLBACK;
