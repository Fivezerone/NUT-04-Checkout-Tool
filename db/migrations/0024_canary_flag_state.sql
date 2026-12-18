-- migrate:up
-- Durable feature-flag rollout state, monotonic sequence, and append-only canary audit log.
CREATE TABLE IF NOT EXISTS exchange.canary_controller_state (
  controller_id text PRIMARY KEY,
  seq bigint NOT NULL CHECK (seq >= 1),
  frozen boolean NOT NULL DEFAULT false,
  freeze_reason text,
  last_action_at timestamptz,
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  flags_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exchange.canary_audit_log (
  audit_id bigserial PRIMARY KEY,
  controller_id text NOT NULL,
  action text NOT NULL,
  seq bigint NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON exchange.canary_controller_state, exchange.canary_audit_log FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON exchange.canary_controller_state TO nutriscore_app;
GRANT SELECT, INSERT ON exchange.canary_audit_log TO nutriscore_app;
GRANT USAGE, SELECT ON SEQUENCE exchange.canary_audit_log_audit_id_seq TO nutriscore_app;

-- migrate:down
DROP TABLE IF EXISTS exchange.canary_audit_log;
DROP TABLE IF EXISTS exchange.canary_controller_state;
