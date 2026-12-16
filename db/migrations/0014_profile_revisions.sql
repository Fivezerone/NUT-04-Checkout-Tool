-- migrate:up
CREATE TABLE clinical.profile_revisions (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  subject_ref text NOT NULL, version integer NOT NULL CHECK (version > 0),
  compiled jsonb NOT NULL CHECK (compiled #>> '{clinicalProfile,signature,jws}' IS NOT NULL),
  PRIMARY KEY (tenant_id, subject_ref, version)
);
ALTER TABLE clinical.profile_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.profile_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON clinical.profile_revisions
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON clinical.profile_revisions FROM PUBLIC;
GRANT SELECT, INSERT ON clinical.profile_revisions TO zone1_clinical_rw;

CREATE TABLE clinical.revision_outbox (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revision_id uuid NOT NULL DEFAULT gen_random_uuid(), subject_ref text NOT NULL,
  kind text NOT NULL, source_id text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY (tenant_id, revision_id), UNIQUE (tenant_id, kind, subject_ref, source_id)
);
ALTER TABLE clinical.revision_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.revision_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON clinical.revision_outbox
  USING (tenant_id::text = (app_private.claims()->>'tenant_id'))
  WITH CHECK (tenant_id::text = (app_private.claims()->>'tenant_id'));
REVOKE ALL ON clinical.revision_outbox FROM PUBLIC;
GRANT SELECT, INSERT ON clinical.revision_outbox TO zone1_clinical_rw;


-- migrate:down
DROP TABLE clinical.revision_outbox;
DROP TABLE clinical.profile_revisions;
