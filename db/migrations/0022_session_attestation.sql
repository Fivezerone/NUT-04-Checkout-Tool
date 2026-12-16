-- migrate:up
-- Prior sessions must reauthenticate to receive attested privileges.
ALTER TABLE public.session_store ADD COLUMN lic_ok boolean NOT NULL DEFAULT false;

-- migrate:down
ALTER TABLE public.session_store DROP COLUMN IF EXISTS lic_ok;
