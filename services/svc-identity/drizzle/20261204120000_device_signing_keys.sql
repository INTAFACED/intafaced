-- svc-identity · hybrid device signatures (#12959). A trusted device may hold one signing key: an ML-DSA-65 key and a
-- P-256 key made together in its browser. While it holds one, the step-ups of the sensitive actions (a withdrawal or
-- payout address, a new agent key, a new device's sign-in, account recovery) are signed by it, and a step-up is minted
-- only when both halves verify. Every key and every signature names its algorithm, so a later pair is added beside it.
-- Only public halves are stored. Recovery keys name their algorithm too: P-256 keys made before stay `p256.v1`.
-- Reversal: the .down.sql of the same name.
CREATE TABLE IF NOT EXISTS "identity"."device_signing_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "identity"."users" ("id") ON DELETE CASCADE,
  "trusted_device_id" uuid NOT NULL REFERENCES "identity"."trusted_devices" ("id") ON DELETE CASCADE,
  "alg" text NOT NULL CHECK ("alg" IN ('mldsa65+p256.v1')),
  "public_key" jsonb NOT NULL,
  "fingerprint" text NOT NULL CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
  "client_request_id" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "revoked_at" timestamptz
);
-- One live key per device: a second is refused, and removing the device ends its key with it.
CREATE UNIQUE INDEX IF NOT EXISTS "device_signing_keys_live_device_idx"
  ON "identity"."device_signing_keys" ("trusted_device_id") WHERE "revoked_at" IS NULL;
CREATE INDEX IF NOT EXISTS "device_signing_keys_user_idx" ON "identity"."device_signing_keys" ("user_id");

-- The device signature a step-up was minted on, kept with the step-up it approved.
ALTER TABLE "identity"."customer_step_ups" ADD COLUMN IF NOT EXISTS "device_key_id" uuid
  REFERENCES "identity"."device_signing_keys" ("id") ON DELETE SET NULL;
ALTER TABLE "identity"."customer_step_ups" ADD COLUMN IF NOT EXISTS "device_signature_alg" text;
ALTER TABLE "identity"."customer_step_ups" ADD COLUMN IF NOT EXISTS "device_signature" jsonb;

ALTER TABLE "identity"."recovery_keys" ADD COLUMN IF NOT EXISTS "alg" text NOT NULL DEFAULT 'p256.v1';
ALTER TABLE "identity"."recovery_keys" DROP CONSTRAINT IF EXISTS "recovery_keys_alg_ck";
ALTER TABLE "identity"."recovery_keys" ADD CONSTRAINT "recovery_keys_alg_ck" CHECK ("alg" IN ('p256.v1', 'mldsa65+p256.v1'));

-- The single-use challenge a device signs for the short withdrawal token (`auth.stepUp`).
ALTER TABLE "identity"."webauthn_challenges" DROP CONSTRAINT IF EXISTS "webauthn_challenges_kind_ck";
ALTER TABLE "identity"."webauthn_challenges"
  ADD CONSTRAINT "webauthn_challenges_kind_ck" CHECK ("kind" IN ('registration', 'authentication', 'step-up', 'second-step', 'owner-proof', 'device-approval'));
