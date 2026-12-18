-- Durable outbox of affiliate commission accruals owed after a merchant settlement posts a positive house fee.
-- Written in the same transaction that moves the settlement to `posted`, so a posted settlement cannot lose its accrual
-- on a crash or identity outage; the retry sweep re-drives any row whose `accrued_at` is NULL (svc-identity dedupes on `fee_event_id`).
-- No balance is stored here — only the fee event already posted to the ledger.
-- Reversal: 20261202102441_pay_affiliate_accruals.down.sql
CREATE TABLE IF NOT EXISTS "pay"."affiliate_accruals" (
  "fee_event_id"    text PRIMARY KEY,
  "settlement_id"   uuid NOT NULL UNIQUE REFERENCES "pay"."settlements" ("id"),
  "user_id"         text NOT NULL,
  "fee_amount"      numeric(38, 18) NOT NULL,
  "fee_asset"       text NOT NULL,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "accrued_at"      timestamptz,
  "attempts"        integer NOT NULL DEFAULT 0,
  "last_attempt_at" timestamptz,
  "last_error"      text,
  CONSTRAINT "pay_affiliate_accruals_fee_positive_ck" CHECK ("fee_amount" > 0),
  CONSTRAINT "pay_affiliate_accruals_attempts_nonneg_ck" CHECK ("attempts" >= 0),
  CONSTRAINT "pay_affiliate_accruals_order_ck" CHECK ("accrued_at" IS NULL OR "accrued_at" >= "created_at")
);

CREATE INDEX IF NOT EXISTS "pay_affiliate_accruals_owed_idx"
  ON "pay"."affiliate_accruals" ("created_at", "fee_event_id")
  WHERE "accrued_at" IS NULL;
