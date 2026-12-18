-- Reversal of the matching up migration: endpoints no longer record when they started failing.
ALTER TABLE "pay"."merchant_webhook_endpoints" DROP COLUMN IF EXISTS "failing_since";
