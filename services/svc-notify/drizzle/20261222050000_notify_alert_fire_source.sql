-- svc-notify · which price each firing was judged by
-- Reversal: 20261222050000_notify_alert_fire_source.down.sql
--
-- mark_price holds the price the alert watched: the mark, the best bid, the best ask or the last trade. The alert's own
-- source can be changed after it fired, so each firing keeps the one it was judged by. Firings written before this
-- migration stay blank, and are shown without a name for their price.

ALTER TABLE "notify"."alert_fires" ADD COLUMN IF NOT EXISTS "source" text;
ALTER TABLE "notify"."alert_fires" DROP CONSTRAINT IF EXISTS "alert_fires_source_ck";
ALTER TABLE "notify"."alert_fires" ADD CONSTRAINT "alert_fires_source_ck" CHECK ("source" IN ('mark', 'bid', 'ask', 'last'));
