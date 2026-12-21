-- Reversal of the matching up migration: deliveries no longer record their claim or the claims they lost.
ALTER TABLE "pay"."merchant_webhook_deliveries" DROP CONSTRAINT IF EXISTS "merchant_webhook_deliveries_lost_claims_ck";
ALTER TABLE "pay"."merchant_webhook_deliveries" DROP COLUMN IF EXISTS "lost_claims";
ALTER TABLE "pay"."merchant_webhook_deliveries" DROP COLUMN IF EXISTS "claimed_at";
