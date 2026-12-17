-- migrate:up
-- Per-tenant monotonic audit sequence for gapless per-tenant hash chain verification.
ALTER TABLE audit.ledger ADD COLUMN IF NOT EXISTS tenant_seq bigint;

-- migrate:down
ALTER TABLE audit.ledger DROP COLUMN IF EXISTS tenant_seq;
