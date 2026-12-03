-- intafaced:destructive — reversal of 20261203153907_pay_receiving_wallet_pending_change.sql; drops any staged pending receiving wallet change columns and their completeness constraint.

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP CONSTRAINT IF EXISTS "merchant_receiving_wallets_pending_complete";

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP COLUMN IF EXISTS "pending_activates_at";

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP COLUMN IF EXISTS "pending_saved_by";

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP COLUMN IF EXISTS "pending_first_address";

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP COLUMN IF EXISTS "pending_extended_public_key";

ALTER TABLE "pay"."merchant_receiving_wallets"
  DROP COLUMN IF EXISTS "pending_network_family";
