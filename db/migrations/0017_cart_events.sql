-- migrate:up
CREATE TABLE exchange.cart_events (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  event_id text NOT NULL, jti text NOT NULL, client_seq bigint NOT NULL,
  episode_id text NOT NULL, occurred_at timestamptz NOT NULL, envelope jsonb NOT NULL,
  PRIMARY KEY (tenant_id,event_id), FOREIGN KEY (tenant_id,jti) REFERENCES exchange.device_grants,
  UNIQUE (tenant_id,jti,client_seq)
);
ALTER TABLE exchange.cart_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchange.cart_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON exchange.cart_events
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON exchange.cart_events FROM PUBLIC;
GRANT SELECT, INSERT ON exchange.cart_events TO zone2_exchange_rw;


-- migrate:down
DROP TABLE exchange.cart_events;
