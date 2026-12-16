-- migrate:up
CREATE TABLE commercial.release_approvals (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  release_id uuid NOT NULL, recipient text NOT NULL, tier text NOT NULL CHECK (tier IN ('T4','T5')),
  period text NOT NULL, expires_at timestamptz NOT NULL, evidence jsonb NOT NULL,
  PRIMARY KEY (tenant_id,release_id), UNIQUE (tenant_id,recipient,tier,period)
);
ALTER TABLE commercial.release_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial.release_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON commercial.release_approvals
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON commercial.release_approvals FROM PUBLIC;
GRANT SELECT, INSERT ON commercial.release_approvals TO zone3_commercial_rw;

CREATE TABLE commercial.release_artifacts (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  release_id uuid NOT NULL, budget_period text NOT NULL, epsilon numeric NOT NULL CHECK(epsilon > 0 AND epsilon <= 1),
  artifact jsonb NOT NULL, PRIMARY KEY (tenant_id,release_id),
  FOREIGN KEY (tenant_id,release_id) REFERENCES commercial.release_approvals
);
ALTER TABLE commercial.release_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial.release_artifacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON commercial.release_artifacts
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON commercial.release_artifacts FROM PUBLIC;
GRANT SELECT, INSERT ON commercial.release_artifacts TO zone3_commercial_rw;


-- migrate:down
DROP TABLE commercial.release_artifacts;
DROP TABLE commercial.release_approvals;
