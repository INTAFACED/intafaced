-- svc-identity · how a session was signed in (#15403): the Security log says "Signed in with a passkey". Written once, on the
-- first row of a session family; a row from before this column, and every refreshed row, stays null and the log says only
-- "Signed in". A sign-up's own session is 'sign_up', which the log shows as the account being made.
-- Reversal: the .down.sql of the same name.
ALTER TABLE "identity"."sessions" ADD COLUMN IF NOT EXISTS "signed_in_with" text
  CHECK ("signed_in_with" IN ('sign_up', 'password', 'passkey', 'email_code', 'device', 'wallet', 'social'));
