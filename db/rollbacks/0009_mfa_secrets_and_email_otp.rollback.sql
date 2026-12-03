-- db/rollbacks/0009_mfa_secrets_and_email_otp.rollback.sql
DROP TABLE IF EXISTS public.mfa_email_challenges CASCADE;
DROP TABLE IF EXISTS public.user_mfa_secrets CASCADE;
