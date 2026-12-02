-- Reverse 20261202143000_margin_adjust_recovery.sql
DROP INDEX IF EXISTS "trade"."position_margin_adjustments_pending_idx";
ALTER TABLE "trade"."position_margin_adjustments"
  DROP COLUMN IF EXISTS "planned_delta",
  DROP COLUMN IF EXISTS "post_attempted_at";
