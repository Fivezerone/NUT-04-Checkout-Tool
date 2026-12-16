-- migrate:up
CREATE TABLE clinical.purchase_revisions (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  subject_ref text NOT NULL, order_key text NOT NULL, revision integer NOT NULL CHECK (revision > 0),
  purchased_at timestamptz NOT NULL, cancelled boolean NOT NULL, source_ref text NOT NULL,
  consent_ref text NOT NULL REFERENCES public.consent_register(consent_ref),
  profile_version integer NOT NULL, items jsonb NOT NULL CHECK (jsonb_typeof(items)='array'),
  event_id text NOT NULL,
  FOREIGN KEY (tenant_id,event_id) REFERENCES exchange.cart_events(tenant_id,event_id),
  PRIMARY KEY (tenant_id,order_key,revision), UNIQUE (tenant_id,source_ref),
  FOREIGN KEY (tenant_id,subject_ref,profile_version) REFERENCES clinical.profile_revisions
);
ALTER TABLE clinical.purchase_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.purchase_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON clinical.purchase_revisions
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON clinical.purchase_revisions FROM PUBLIC;
GRANT SELECT, INSERT ON clinical.purchase_revisions TO zone1_clinical_rw;

CREATE TABLE clinical.pipeline_runs (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  run_id uuid DEFAULT gen_random_uuid(), watermark timestamptz NOT NULL, quality jsonb NOT NULL,
  passed boolean NOT NULL, PRIMARY KEY (tenant_id,run_id)
);
ALTER TABLE clinical.pipeline_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.pipeline_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON clinical.pipeline_runs
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON clinical.pipeline_runs FROM PUBLIC;
GRANT SELECT, INSERT ON clinical.pipeline_runs TO zone1_clinical_rw;

CREATE INDEX purchase_history ON clinical.purchase_revisions(tenant_id,subject_ref,order_key,revision DESC);

-- migrate:down
DROP TABLE clinical.pipeline_runs;
DROP TABLE clinical.purchase_revisions;
