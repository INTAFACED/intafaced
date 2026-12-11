-- svc-identity · a passkey where a signed-in change asks for the password (#13239). `owner-proof` is the single-use passkey
-- challenge it answers: never a sign-in and never a confirmation of money out.
-- Reversal: the .down.sql of the same name.
ALTER TABLE "identity"."webauthn_challenges" DROP CONSTRAINT IF EXISTS "webauthn_challenges_kind_ck";
ALTER TABLE "identity"."webauthn_challenges"
  ADD CONSTRAINT "webauthn_challenges_kind_ck" CHECK ("kind" IN ('registration', 'authentication', 'step-up', 'second-step', 'owner-proof'));
