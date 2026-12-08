-- A standing-order run's post attempt, committed before the post (project-state#4442).
--
-- `attempted_at` is set when the occurrence is claimed, in the same transaction as the post, so a rollback after the
-- ledger commits loses it. `post_attempted_at` is written and committed before the post: it is the run's counted
-- reservation against the sender's daily limit, and it keeps the occurrence pending while that post may still land.
--
-- Reversal: 20261206010000_schedule_post_attempt.down.sql

ALTER TABLE "bank"."transfer_executions"
  ADD COLUMN IF NOT EXISTS "post_attempted_at" timestamptz;

-- A claim already pending at upgrade may have a post in flight: treat it as attempted when it was claimed, so it is
-- decided from its ledger key once the in-flight bound has passed, never refused blind.
UPDATE "bank"."transfer_executions"
   SET "post_attempted_at" = "attempted_at"
 WHERE "status" = 'pending'
   AND "post_attempted_at" IS NULL;
