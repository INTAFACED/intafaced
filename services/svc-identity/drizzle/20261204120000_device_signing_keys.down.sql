-- Reversal of 20261204120000_device_signing_keys.sql
DELETE FROM "identity"."webauthn_challenges" WHERE "kind" = 'device-approval';
ALTER TABLE "identity"."webauthn_challenges" DROP CONSTRAINT IF EXISTS "webauthn_challenges_kind_ck";
ALTER TABLE "identity"."webauthn_challenges"
  ADD CONSTRAINT "webauthn_challenges_kind_ck" CHECK ("kind" IN ('registration', 'authentication', 'step-up', 'second-step', 'owner-proof'));
ALTER TABLE "identity"."recovery_keys" DROP CONSTRAINT IF EXISTS "recovery_keys_alg_ck";
ALTER TABLE "identity"."recovery_keys" DROP COLUMN IF EXISTS "alg";
ALTER TABLE "identity"."customer_step_ups" DROP COLUMN IF EXISTS "device_signature";
ALTER TABLE "identity"."customer_step_ups" DROP COLUMN IF EXISTS "device_signature_alg";
ALTER TABLE "identity"."customer_step_ups" DROP COLUMN IF EXISTS "device_key_id";
DROP INDEX IF EXISTS "identity"."device_signing_keys_user_idx";
DROP INDEX IF EXISTS "identity"."device_signing_keys_live_device_idx";
DROP TABLE IF EXISTS "identity"."device_signing_keys";
