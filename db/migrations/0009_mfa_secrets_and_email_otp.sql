-- migrate:up
-- db/migrations/0009_mfa_secrets_and_email_otp.sql
-- Phase Option-3 MFA: Persistent TOTP Enrollment Secrets & Email OTP Challenges.
-- References: DPA s.46, NIST AAL2; AuthContext + MfaChallenge fallback.

CREATE TABLE IF NOT EXISTS public.user_mfa_secrets (
  user_id     text PRIMARY KEY,
  totp_secret text NOT NULL,
  verified    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mfa_email_challenges (
  challenge_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sid          text NOT NULL,
  user_id      text NOT NULL,
  email        text NOT NULL,
  salt         text NOT NULL,
  code_hash    text NOT NULL,
  attempts     integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mfa_email_challenges_lookup
  ON public.mfa_email_challenges (sid, user_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_mfa_secrets TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mfa_email_challenges TO service_role;

-- migrate:down
DROP TABLE IF EXISTS public.mfa_email_challenges CASCADE;
DROP TABLE IF EXISTS public.user_mfa_secrets CASCADE;
