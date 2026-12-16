-- migrate:up
CREATE TABLE exchange.device_grants (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  jti text NOT NULL, subject_ref text NOT NULL, shopper_ref text NOT NULL,
  retailer text NOT NULL, audience text NOT NULL, key_thumbprint text NOT NULL,
  c1 text NOT NULL REFERENCES public.consent_register(consent_ref),
  c2 text REFERENCES public.consent_register(consent_ref), profile_version integer NOT NULL,
  expires_at timestamptz NOT NULL, lease_until timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, jti), CHECK (lease_until <= expires_at)
);
ALTER TABLE exchange.device_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchange.device_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON exchange.device_grants
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON exchange.device_grants FROM PUBLIC;
GRANT SELECT, INSERT ON exchange.device_grants TO zone2_exchange_rw;

CREATE INDEX device_grants_receipt ON exchange.device_grants(tenant_id,c1);

-- Only expose the row matching the already validated receipt and the presented code digest.
GRANT SELECT (id,tenant_id,patient_ref,code,status,expires_at), UPDATE (status,confirmed_at)
  ON public.patient_links TO zone2_exchange_rw;
CREATE POLICY exchange_link_lookup ON public.patient_links FOR SELECT TO zone2_exchange_rw
  USING (tenant_id::text = (app_private.claims()->>'tenant_id')
    AND patient_ref = current_setting('nut.link_subject',true)
    AND code = current_setting('nut.link_digest',true));
CREATE POLICY exchange_link_redeem ON public.patient_links FOR UPDATE TO zone2_exchange_rw
  USING (tenant_id::text = (app_private.claims()->>'tenant_id')
    AND patient_ref = current_setting('nut.link_subject',true)
    AND code = current_setting('nut.link_digest',true) AND status='pending' AND expires_at>now())
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id')
    AND patient_ref = current_setting('nut.link_subject',true)
    AND code = current_setting('nut.link_digest',true) AND status='confirmed' AND confirmed_at IS NOT NULL);

-- migrate:down
DROP POLICY exchange_link_redeem ON public.patient_links;
DROP POLICY exchange_link_lookup ON public.patient_links;
REVOKE SELECT (id,tenant_id,patient_ref,code,status,expires_at), UPDATE (status,confirmed_at)
  ON public.patient_links FROM zone2_exchange_rw;
DROP TABLE exchange.device_grants;
