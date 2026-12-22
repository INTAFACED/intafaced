-- svc-notify · when each price alert was last checked against a readable price, and the last span nobody checked it
-- Reversal: 20261222020000_notify_alert_checked.down.sql
--
-- checked_at is written by the alert sweep at most every 15 seconds. When a check comes more than a minute after the one
-- before it, that span is kept, so a person is told their alert may have missed a touch in it. Existing rows start blank.

ALTER TABLE "notify"."price_alerts" ADD COLUMN IF NOT EXISTS "checked_at" timestamp with time zone;
ALTER TABLE "notify"."price_alerts" ADD COLUMN IF NOT EXISTS "unwatched_from" timestamp with time zone;
ALTER TABLE "notify"."price_alerts" ADD COLUMN IF NOT EXISTS "unwatched_to" timestamp with time zone;
