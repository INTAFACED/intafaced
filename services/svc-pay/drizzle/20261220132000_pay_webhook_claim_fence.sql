-- A WEBHOOK DELIVERY'S CLAIM, AND THE CLAIMS IT LOST (PH-merchant-11).
--
-- Not money: the outgoing merchant webhook journal only. Nothing here holds a balance or moves value.
--
--  · claimed_at: set when a sender claims the delivery, cleared when that sender records the attempt's outcome. While
--    it is set an attempt is under way, so a resend or a recovery does not start a second send beside it. It is also
--    the claim's fence: an outcome is recorded only by the sender that holds the claim, so a sender that outlived its
--    lease cannot overwrite the attempt that came after it.
--  · lost_claims: claims that ended with no outcome recorded (the sender crashed, or lost its database mid-attempt).
--    The next claim counts it. The outcome of a send sets it back to 0. A delivery that loses more claims in a row than it
--    may be tried is set aside as dead with the error webhook_attempt_lost, instead of being claimed for ever, and can
--    be resent from Deliveries like any other dead delivery.
--
-- NULL and 0 on rows from before: none of them is counted as in flight.
ALTER TABLE "pay"."merchant_webhook_deliveries" ADD COLUMN IF NOT EXISTS "claimed_at" timestamptz;
ALTER TABLE "pay"."merchant_webhook_deliveries" ADD COLUMN IF NOT EXISTS "lost_claims" integer NOT NULL DEFAULT 0;
ALTER TABLE "pay"."merchant_webhook_deliveries" DROP CONSTRAINT IF EXISTS "merchant_webhook_deliveries_lost_claims_ck";
ALTER TABLE "pay"."merchant_webhook_deliveries" ADD CONSTRAINT "merchant_webhook_deliveries_lost_claims_ck" CHECK ("lost_claims" >= 0);
