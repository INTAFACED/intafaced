-- svc-identity · how each sign-in was made, for the person's own security log on Account (#15392). Written once, on the
-- session a sign-in opens; a refreshed session and every row from before this change leave it empty.
-- Reversal: 20261213030000_session_signin_method.down.sql
ALTER TABLE "identity"."sessions" ADD COLUMN IF NOT EXISTS "signin_method" text
  CHECK ("signin_method" IN ('password', 'email_code', 'passkey', 'linked', 'new_device', 'sign_up'));
