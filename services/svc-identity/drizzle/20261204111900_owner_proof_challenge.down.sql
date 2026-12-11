-- intafaced:destructive drops any waiting owner-proof challenge; those changes ask for the password again.
DELETE FROM "identity"."webauthn_challenges" WHERE "kind" = 'owner-proof';
ALTER TABLE "identity"."webauthn_challenges" DROP CONSTRAINT IF EXISTS "webauthn_challenges_kind_ck";
ALTER TABLE "identity"."webauthn_challenges"
  ADD CONSTRAINT "webauthn_challenges_kind_ck" CHECK ("kind" IN ('registration', 'authentication', 'step-up', 'second-step'));
