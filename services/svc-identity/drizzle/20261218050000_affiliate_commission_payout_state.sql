-- svc-identity · each commission says whether it is owed, paid or held, and why (#16086)
-- Reversal: 20261218050000_affiliate_commission_payout_state.down.sql
--
-- A row written from now on starts owed and due at once; the payout sweep claims due rows and settles them.
-- payout_next_attempt_at NULL means the sweep leaves the row alone: an operator pays it, with a second person's approval.
-- Rows written before this migration never recorded what became of them, nor whether an operator or a fee wrote them, so
-- they start held for that reason instead of being paid unasked. The operator payout is safe to run on one already paid:
-- the ledger key is the same.

ALTER TABLE "identity"."affiliate_commission_accruals"
  ADD COLUMN IF NOT EXISTS "payout_status" text NOT NULL DEFAULT 'held',
  ADD COLUMN IF NOT EXISTS "payout_reason" text DEFAULT 'affiliate.payout.outcome_unrecorded',
  ADD COLUMN IF NOT EXISTS "payout_tx_id" text,
  ADD COLUMN IF NOT EXISTS "payout_attempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "payout_next_attempt_at" timestamptz;

ALTER TABLE "identity"."affiliate_commission_accruals"
  ALTER COLUMN "payout_status" SET DEFAULT 'owed',
  ALTER COLUMN "payout_reason" SET DEFAULT NULL,
  ALTER COLUMN "payout_next_attempt_at" SET DEFAULT now();

ALTER TABLE "identity"."affiliate_commission_accruals"
  DROP CONSTRAINT IF EXISTS "affiliate_commission_accruals_payout_ck";

ALTER TABLE "identity"."affiliate_commission_accruals"
  ADD CONSTRAINT "affiliate_commission_accruals_payout_ck" CHECK (
    ("payout_status" = 'owed' AND "payout_tx_id" IS NULL)
    OR ("payout_status" = 'held' AND "payout_tx_id" IS NULL AND "payout_reason" IS NOT NULL)
    OR ("payout_status" = 'paid' AND "payout_tx_id" IS NOT NULL AND "payout_reason" IS NULL)
  );

CREATE INDEX IF NOT EXISTS "affiliate_commission_accruals_payout_due_idx"
  ON "identity"."affiliate_commission_accruals" ("payout_next_attempt_at")
  WHERE "payout_status" <> 'paid';
