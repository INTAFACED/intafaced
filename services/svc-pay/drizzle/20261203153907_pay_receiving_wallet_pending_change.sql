-- Receiving wallet changes wait out the same hold as payout destinations (issue #12771).
-- Reversal: 20261203153907_pay_receiving_wallet_pending_change.down.sql
--
-- A change to an already-set receiving wallet is staged in pending_* beside the active key and
-- becomes active only once pending_activates_at has passed. Until then, new crypto payments
-- keep deriving addresses from the active extended_public_key, and the owner can cancel the
-- pending change.

ALTER TABLE "pay"."merchant_receiving_wallets"
  ADD COLUMN IF NOT EXISTS "pending_network_family" text;

ALTER TABLE "pay"."merchant_receiving_wallets"
  ADD COLUMN IF NOT EXISTS "pending_extended_public_key" text;

ALTER TABLE "pay"."merchant_receiving_wallets"
  ADD COLUMN IF NOT EXISTS "pending_first_address" text;

ALTER TABLE "pay"."merchant_receiving_wallets"
  ADD COLUMN IF NOT EXISTS "pending_saved_by" uuid;

ALTER TABLE "pay"."merchant_receiving_wallets"
  ADD COLUMN IF NOT EXISTS "pending_activates_at" timestamptz;

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP CONSTRAINT IF EXISTS "merchant_receiving_wallets_pending_complete";

ALTER TABLE "pay"."merchant_receiving_wallets"
  ADD CONSTRAINT "merchant_receiving_wallets_pending_complete" CHECK (
    (
      "pending_network_family" IS NULL
      AND "pending_extended_public_key" IS NULL
      AND "pending_first_address" IS NULL
      AND "pending_saved_by" IS NULL
      AND "pending_activates_at" IS NULL
    )
    OR (
      "pending_network_family" IN ('evm')
      AND "pending_extended_public_key" IS NOT NULL
      AND "pending_first_address" IS NOT NULL
      AND "pending_saved_by" IS NOT NULL
      AND "pending_activates_at" IS NOT NULL
      AND length(btrim("pending_extended_public_key")) > 0
      AND length(btrim("pending_first_address")) > 0
    )
  );
