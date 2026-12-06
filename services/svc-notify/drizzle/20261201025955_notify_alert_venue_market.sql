-- svc-notify · price alerts on the venue's markets (#11992)
-- Reversal: 20261201025955_notify_alert_venue_market.down.sql
--
-- An alert's market is a typed reference: 'ours' (market_id is one of our own market ids, as every alert was before this
-- migration) or 'venue' (market_id is a symbol the venue door lists, marked from svc-trade's public venue prices). Every
-- existing row reads as one of our own markets.

ALTER TABLE "notify"."price_alerts" ADD COLUMN IF NOT EXISTS "market_kind" text NOT NULL DEFAULT 'ours';
ALTER TABLE "notify"."price_alerts" DROP CONSTRAINT IF EXISTS "price_alerts_market_kind_ck";
ALTER TABLE "notify"."price_alerts" ADD CONSTRAINT "price_alerts_market_kind_ck" CHECK ("market_kind" IN ('ours', 'venue'));
