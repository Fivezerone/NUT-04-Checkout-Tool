-- migrate:up
CREATE TABLE commercial.evaluation_runs (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  run_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('pilot','capacity','model','restore','launch')),
  evidence jsonb NOT NULL, decision text NOT NULL CHECK(decision IN ('hold','review','approved')),
  PRIMARY KEY (tenant_id,run_id)
);
ALTER TABLE commercial.evaluation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial.evaluation_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON commercial.evaluation_runs
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON commercial.evaluation_runs FROM PUBLIC;
GRANT SELECT, INSERT ON commercial.evaluation_runs TO zone3_commercial_rw;

CREATE TABLE commercial.statement_entries (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  entry_id uuid NOT NULL, release_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0), currency text NOT NULL CHECK(currency='KES'),
  reversal_of uuid, signature text NOT NULL, PRIMARY KEY (tenant_id, entry_id),
  FOREIGN KEY (tenant_id,release_id) REFERENCES commercial.release_artifacts,
  FOREIGN KEY (tenant_id,reversal_of) REFERENCES commercial.statement_entries,
  UNIQUE(tenant_id,reversal_of), CHECK((amount_minor < 0) = (reversal_of IS NOT NULL))
);
CREATE UNIQUE INDEX statement_one_charge ON commercial.statement_entries (tenant_id,release_id)
  WHERE reversal_of IS NULL;
ALTER TABLE commercial.statement_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial.statement_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON commercial.statement_entries
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON commercial.statement_entries FROM PUBLIC;
GRANT SELECT, INSERT ON commercial.statement_entries TO zone3_commercial_rw;


-- migrate:down
DROP TABLE commercial.statement_entries;
DROP TABLE commercial.evaluation_runs;
