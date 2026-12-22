-- Reversal of 20261222020000_notify_alert_checked.sql. The columns only say when an alert was last checked; no alert is lost.
ALTER TABLE "notify"."price_alerts" DROP COLUMN IF EXISTS "unwatched_to";
ALTER TABLE "notify"."price_alerts" DROP COLUMN IF EXISTS "unwatched_from";
ALTER TABLE "notify"."price_alerts" DROP COLUMN IF EXISTS "checked_at";
