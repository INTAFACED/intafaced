-- svc-notify · an alert on more than one price: a study of the chart, a drawn line, funding, open interest or the move of a day
--
-- Blank for every alert on a price alone. The shape is `watchSchema` in packages/contracts/src/alert-watch.ts.

ALTER TABLE "notify"."price_alerts" ADD COLUMN IF NOT EXISTS "watch" jsonb;

ALTER TABLE "notify"."price_alerts" DROP CONSTRAINT IF EXISTS "price_alerts_kind_ck";
ALTER TABLE "notify"."price_alerts" ADD CONSTRAINT "price_alerts_kind_ck"
  CHECK ("kind" IN ('price', 'funding', 'liquidation_proximity', 'whale', 'watch') AND ("kind" = 'watch') = ("watch" IS NOT NULL));
