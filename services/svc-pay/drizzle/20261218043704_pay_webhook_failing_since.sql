-- WHEN A WEBHOOK ENDPOINT STARTED FAILING (#16091).
--
-- Set by the first failed try after a delivery (or after the endpoint was added, moved or turned on), cleared by the next
-- delivery. An endpoint is turned off by itself only when an event ran out of tries and this is older than
-- PAY_WEBHOOK_DISABLE_AFTER_SECONDS. NULL on rows from before: their period starts at their next failed try.
ALTER TABLE "pay"."merchant_webhook_endpoints" ADD COLUMN IF NOT EXISTS "failing_since" timestamptz;
