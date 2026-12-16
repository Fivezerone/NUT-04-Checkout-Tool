DROP POLICY exchange_link_redeem ON public.patient_links;
DROP POLICY exchange_link_lookup ON public.patient_links;
REVOKE SELECT (id,tenant_id,patient_ref,code,status,expires_at), UPDATE (status,confirmed_at)
  ON public.patient_links FROM zone2_exchange_rw;
DROP TABLE exchange.device_grants;
