-- Track when an isolated margin adjustment last attempted a ledger post, and the delta it planned to post,
-- so a retry or background reconcile never recomputes a different ledger body under the same sequence after
-- funding, and only releases an absent key once POST_IN_FLIGHT_BOUND_SECONDS have elapsed since the last attempt.
-- Reversal: 20261202143000_margin_adjust_recovery.down.sql
ALTER TABLE "trade"."position_margin_adjustments"
  ADD COLUMN IF NOT EXISTS "post_attempted_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "planned_delta" numeric(38, 18);

CREATE INDEX IF NOT EXISTS "position_margin_adjustments_pending_idx"
  ON "trade"."position_margin_adjustments" ("created_at", "position_id")
  WHERE "status" = 'pending';
