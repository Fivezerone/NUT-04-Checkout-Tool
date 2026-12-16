-- migrate:up
CREATE TABLE commercial.product_versions (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  retailer text NOT NULL, sku text NOT NULL, version text NOT NULL,
  evidence_sha256 text NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  product jsonb NOT NULL, PRIMARY KEY (tenant_id, retailer, sku, version)
);
ALTER TABLE commercial.product_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial.product_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON commercial.product_versions
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON commercial.product_versions FROM PUBLIC;
GRANT SELECT, INSERT ON commercial.product_versions TO zone3_commercial_rw;

CREATE TABLE commercial.price_observations (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  retailer text NOT NULL, sku text NOT NULL, version text NOT NULL,
  observed_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, source_ref text NOT NULL,
  currency text NOT NULL CHECK (currency='KES'), amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  CHECK (expires_at > observed_at), PRIMARY KEY (tenant_id, retailer, sku, version, observed_at),
  FOREIGN KEY (tenant_id, retailer, sku, version) REFERENCES commercial.product_versions
);
ALTER TABLE commercial.price_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial.price_observations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON commercial.price_observations
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON commercial.price_observations FROM PUBLIC;
GRANT SELECT, INSERT ON commercial.price_observations TO zone3_commercial_rw;


-- migrate:down
DROP TABLE commercial.price_observations;
DROP TABLE commercial.product_versions;
