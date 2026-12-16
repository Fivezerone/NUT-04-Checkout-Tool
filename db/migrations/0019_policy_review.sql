-- migrate:up
CREATE TABLE clinical.policy_reviews (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  proposal_id uuid NOT NULL, stage text NOT NULL CHECK(stage IN ('proposed','decided')),
  subject_ref text NOT NULL, document jsonb NOT NULL, PRIMARY KEY (tenant_id,proposal_id,stage)
);
ALTER TABLE clinical.policy_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.policy_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON clinical.policy_reviews
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON clinical.policy_reviews FROM PUBLIC;
GRANT SELECT, INSERT ON clinical.policy_reviews TO zone1_clinical_rw;


-- migrate:down
DROP TABLE clinical.policy_reviews;
