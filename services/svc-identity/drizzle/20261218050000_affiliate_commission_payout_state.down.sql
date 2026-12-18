-- Reverses 20261218050000_affiliate_commission_payout_state.sql
DROP INDEX IF EXISTS "identity"."affiliate_commission_accruals_payout_due_idx";

ALTER TABLE "identity"."affiliate_commission_accruals"
  DROP CONSTRAINT IF EXISTS "affiliate_commission_accruals_payout_ck",
  DROP COLUMN IF EXISTS "payout_next_attempt_at",
  DROP COLUMN IF EXISTS "payout_attempts",
  DROP COLUMN IF EXISTS "payout_tx_id",
  DROP COLUMN IF EXISTS "payout_reason",
  DROP COLUMN IF EXISTS "payout_status";
