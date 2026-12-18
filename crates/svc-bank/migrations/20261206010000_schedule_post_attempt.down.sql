-- Reverses 20261206010000_schedule_post_attempt.sql.

ALTER TABLE "bank"."transfer_executions" DROP COLUMN IF EXISTS "post_attempted_at";
