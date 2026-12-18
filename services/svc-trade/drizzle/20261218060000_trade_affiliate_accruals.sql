-- trade.affiliate_accruals · the affiliate commission accruals svc-trade still owes svc-identity (#16094)
-- Reversal: 20261218060000_trade_affiliate_accruals.down.sql
--
-- One row per fee leg, written by the statement that stamps the fill booked, so a booked fill cannot lose its accrual to a
-- crash or an identity outage. The sweep retries every row whose accrued_at is NULL; svc-identity dedupes on fee_event_id.
-- No balance is stored here: fee_amount is the fee the ledger already posted for that leg, net of a maker rebate paid from it.
CREATE TABLE IF NOT EXISTS "trade"."affiliate_accruals" (
  "fee_event_id"    text PRIMARY KEY,
  "fill_id"         uuid NOT NULL UNIQUE REFERENCES "trade"."fills" ("id"),
  "user_id"         uuid NOT NULL,
  "fee_amount"      numeric(38, 18) NOT NULL,
  "fee_asset"       text NOT NULL,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "accrued_at"      timestamptz,
  "attempts"        integer NOT NULL DEFAULT 0,
  "last_attempt_at" timestamptz,
  "last_error"      text,
  CONSTRAINT "trade_affiliate_accruals_fee_positive_ck" CHECK ("fee_amount" > 0),
  CONSTRAINT "trade_affiliate_accruals_attempts_nonneg_ck" CHECK ("attempts" >= 0),
  CONSTRAINT "trade_affiliate_accruals_order_ck" CHECK ("accrued_at" IS NULL OR "accrued_at" >= "created_at")
);

CREATE INDEX IF NOT EXISTS "trade_affiliate_accruals_owed_idx"
  ON "trade"."affiliate_accruals" ("last_attempt_at" NULLS FIRST, "created_at")
  WHERE "accrued_at" IS NULL;
