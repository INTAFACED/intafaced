-- Reversal of the matching up migration: withdrawals no longer record when their hold was last asked for.
ALTER TABLE "pay"."withdrawals" DROP COLUMN IF EXISTS "hold_attempted_at";
