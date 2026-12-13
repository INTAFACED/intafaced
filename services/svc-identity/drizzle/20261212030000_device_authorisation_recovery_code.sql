-- svc-identity · a new device approved by emailed code (#13274). While the account has a live device holding a signing key,
-- an emailed code alone no longer approves a new device: that device approves it, or the sign-in that opened the
-- request spent one of the account's recovery codes. This column records that it did.
-- Reversal: the .down.sql of the same name.
ALTER TABLE "identity"."device_authorisations" ADD COLUMN IF NOT EXISTS "recovery_code" boolean NOT NULL DEFAULT false;
