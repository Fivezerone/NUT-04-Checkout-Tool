-- migrate:up
-- =============================================================================
-- Migration 0013: Wave 5 Contraction — Retire Shims/Premium & Harden Zone Roles
-- Closes: RB-08 (contraction), RB-14 (per-zone NOLOGIN NOBYPASSRLS DB roles), RB-16 (drop premium remnants)
-- Blueprint refs: ADR-001, ADR-008, ADR-012, ADR-018
-- =============================================================================

-- 1. Drop transitional constraint & remove quarantined legacy admin rows (RB-08 contraction)
ALTER TABLE public.tenant_members
  DROP CONSTRAINT IF EXISTS tenant_members_role_transitional;

ALTER TABLE public.tenant_members
  DROP CONSTRAINT IF EXISTS tenant_members_role_check;

DELETE FROM public.tenant_members
 WHERE role IN ('super_admin', 'tenant_admin', 'viewing_dietician', 'compliance_auditor', 'commercial_stakeholder')
   AND status = 'suspended';

DO $$
DECLARE
  v_legacy_active bigint;
BEGIN
  SELECT COUNT(*) INTO v_legacy_active
    FROM public.tenant_members
   WHERE role NOT LIKE 'role:%';
  IF v_legacy_active > 0 THEN
    RAISE EXCEPTION 'CANONICAL_ROLE_CONTRACT_ABORT: % non-canonical tenant_members rows remain active', v_legacy_active;
  END IF;
END
$$;

ALTER TABLE public.tenant_members
  ADD CONSTRAINT tenant_members_role_canonical
  CHECK (role ~ '^role:[a-z0-9_]+$');

-- Explicitly guarantee FORCE ROW LEVEL SECURITY across core multi-tenant & IAM tables (RB-19)
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
ALTER TABLE iam.role_assignments FORCE ROW LEVEL SECURITY;

-- 2. Retire patient premium tables & columns (RB-16) — abort if live payment data exists
DO $$
DECLARE
  v_payments_cnt bigint := 0;
  v_premium_cat_cnt bigint := 0;
BEGIN
  IF to_regclass('public.payments') IS NOT NULL THEN
    EXECUTE 'SELECT COUNT(*) FROM public.payments' INTO v_payments_cnt;
    IF v_payments_cnt > 0 THEN
      RAISE EXCEPTION 'PREMIUM_DROP_ABORTED: public.payments has % rows', v_payments_cnt;
    END IF;
  END IF;
  IF to_regclass('public.catalog_premium') IS NOT NULL THEN
    EXECUTE 'SELECT COUNT(*) FROM public.catalog_premium' INTO v_premium_cat_cnt;
    IF v_premium_cat_cnt > 0 THEN
      RAISE EXCEPTION 'PREMIUM_DROP_ABORTED: public.catalog_premium has % rows', v_premium_cat_cnt;
    END IF;
  END IF;
END
$$;

-- Update catalog_release_publish to remove public.catalog_premium dependency
CREATE OR REPLACE FUNCTION public.catalog_release_publish(
  p_manifest jsonb, p_signature text, p_key_id text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max_seq bigint;
  v_id      bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('catalog_release_publish'));

  SELECT COALESCE((SELECT MAX(seq) FROM public.catalog_products), 0)
    INTO v_max_seq;

  IF (p_manifest->>'max_seq')::bigint <> v_max_seq THEN
    RAISE EXCEPTION 'manifest max_seq % does not match current catalog max_seq %',
      p_manifest->>'max_seq', v_max_seq;
  END IF;

  UPDATE public.catalog_releases SET is_current = false WHERE is_current;
  INSERT INTO public.catalog_releases (manifest, signature, key_id, is_current)
    VALUES (p_manifest, p_signature, p_key_id, true)
    RETURNING id INTO v_id;
  RETURN v_id;
END $$;

DROP POLICY IF EXISTS tenant_isolation_payments ON public.payments;
DROP TABLE IF EXISTS public.payments;
DROP TABLE IF EXISTS public.catalog_premium;
ALTER TABLE public.users DROP COLUMN IF EXISTS is_premium;

-- 3. Provision strict per-zone non-login NOLOGIN NOBYPASSRLS DB roles (RB-14, ADR-018)
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY[
    'zone1_clinical_rw',
    'zone2_exchange_rw',
    'zone3_commercial_rw',
    'zone4_enclave_ro'
  ]
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOBYPASSRLS NOINHERIT', r);
    ELSE
      EXECUTE format('ALTER ROLE %I NOLOGIN NOBYPASSRLS NOINHERIT', r);
    END IF;
  END LOOP;
END
$$;

-- Remove legacy service_role escalation from PostgREST authenticator (ADR-001/RB-14)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE service_role FROM authenticator;
  END IF;
END
$$;

-- Zone 1 (Clinical PHI + Iam metadata + WORM audit append)
GRANT USAGE ON SCHEMA clinical, iam, audit TO zone1_clinical_rw;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA clinical TO zone1_clinical_rw;
REVOKE DELETE, TRUNCATE ON clinical.clinical_records FROM zone1_clinical_rw;
GRANT SELECT ON ALL TABLES IN SCHEMA iam TO zone1_clinical_rw;
GRANT INSERT ON iam.break_glass_grants TO zone1_clinical_rw;
GRANT USAGE ON SCHEMA audit TO zone1_clinical_rw;
GRANT SELECT, INSERT ON audit.ledger TO zone1_clinical_rw;

-- Zone 2 (Token exchange + consent/revocation + audit)
GRANT USAGE ON SCHEMA exchange, audit TO zone2_exchange_rw;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA exchange TO zone2_exchange_rw;
GRANT SELECT, INSERT ON audit.ledger TO zone2_exchange_rw;

-- Zone 3 (Commercial catalogue + sponsorship; zero clinical/Stage 1 access)
GRANT USAGE ON SCHEMA commercial, audit TO zone3_commercial_rw;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA commercial TO zone3_commercial_rw;
GRANT INSERT ON audit.ledger TO zone3_commercial_rw;

-- Zone 4 (Enclaves read-only gold analytics)
GRANT USAGE ON SCHEMA gold TO zone4_enclave_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA gold TO zone4_enclave_ro;


-- migrate:down
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA gold FROM zone4_enclave_ro;
REVOKE ALL PRIVILEGES ON SCHEMA gold FROM zone4_enclave_ro;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA commercial FROM zone3_commercial_rw;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA audit FROM zone1_clinical_rw, zone2_exchange_rw, zone3_commercial_rw;
REVOKE ALL PRIVILEGES ON SCHEMA commercial, audit FROM zone3_commercial_rw;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA exchange FROM zone2_exchange_rw;
REVOKE ALL PRIVILEGES ON SCHEMA exchange, audit FROM zone2_exchange_rw;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA clinical FROM zone1_clinical_rw;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA iam FROM zone1_clinical_rw;
REVOKE ALL PRIVILEGES ON SCHEMA clinical, iam, audit FROM zone1_clinical_rw;

DROP OWNED BY zone4_enclave_ro;
DROP OWNED BY zone3_commercial_rw;
DROP OWNED BY zone2_exchange_rw;
DROP OWNED BY zone1_clinical_rw;

DROP ROLE IF EXISTS zone4_enclave_ro;
DROP ROLE IF EXISTS zone3_commercial_rw;
DROP ROLE IF EXISTS zone2_exchange_rw;
DROP ROLE IF EXISTS zone1_clinical_rw;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT service_role TO authenticator;
  END IF;
END
$$;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_premium boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.payments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid REFERENCES public.tenants(id),
  user_id    uuid NOT NULL,
  status     text NOT NULL DEFAULT 'pending',
  amount_kes integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.catalog_premium (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer     text NOT NULL,
  product_id   text NOT NULL,
  seq          bigint NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.catalog_release_publish(
  p_manifest jsonb, p_signature text, p_key_id text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max_seq bigint;
  v_id      bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('catalog_release_publish'));
  SELECT GREATEST(
    COALESCE((SELECT MAX(seq) FROM public.catalog_products), 0),
    COALESCE((SELECT MAX(seq) FROM public.catalog_premium), 0)
  ) INTO v_max_seq;
  IF (p_manifest->>'max_seq')::bigint <> v_max_seq THEN
    RAISE EXCEPTION 'manifest max_seq % does not match current catalog max_seq %',
      p_manifest->>'max_seq', v_max_seq;
  END IF;
  UPDATE public.catalog_releases SET is_current = false WHERE is_current;
  INSERT INTO public.catalog_releases (manifest, signature, key_id, is_current)
    VALUES (p_manifest, p_signature, p_key_id, true)
    RETURNING id INTO v_id;
  RETURN v_id;
END $$;

ALTER TABLE public.tenant_members
  DROP CONSTRAINT IF EXISTS tenant_members_role_canonical;

ALTER TABLE public.tenant_members
  ADD CONSTRAINT tenant_members_role_transitional
  CHECK (
    role LIKE 'role:%'
    OR role IN ('patient', 'writing_clinician', 'viewing_dietician', 'compliance_auditor', 'commercial_stakeholder', 'tenant_admin', 'super_admin')
  );
