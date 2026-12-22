-- Reversal of 20261222050000_notify_alert_fire_source.sql. The column only names which price a firing was judged by; no firing is lost.
ALTER TABLE "notify"."alert_fires" DROP CONSTRAINT IF EXISTS "alert_fires_source_ck";
ALTER TABLE "notify"."alert_fires" DROP COLUMN IF EXISTS "source";
