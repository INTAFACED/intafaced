-- Durable outbox of affiliate commission accruals owed after a P2P escrowRelease posts a positive house fee.
-- Written before `settled_at` is stamped so a release cannot complete without either accruing or recording what is owed;
-- the sweep retries any row whose `accrued_at` is NULL (svc-identity dedupes on `fee_event_id`).
-- No balance is stored here — only the fee event already posted to the ledger.
-- Reversal: 20261202102441_p2p_affiliate_accruals.down.sql
CREATE TABLE IF NOT EXISTS "p2p"."affiliate_accruals" (
  "fee_event_id"    text PRIMARY KEY,
  "trade_id"        uuid NOT NULL UNIQUE REFERENCES "p2p"."p2p_trades" ("id"),
  "user_id"         text NOT NULL,
  "fee_amount"      numeric(38, 18) NOT NULL,
  "fee_asset"       text NOT NULL,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "accrued_at"      timestamptz,
  "attempts"        integer NOT NULL DEFAULT 0,
  "last_attempt_at" timestamptz,
  "last_error"      text,
  CONSTRAINT "p2p_affiliate_accruals_fee_positive_ck" CHECK ("fee_amount" > 0),
  CONSTRAINT "p2p_affiliate_accruals_attempts_nonneg_ck" CHECK ("attempts" >= 0),
  CONSTRAINT "p2p_affiliate_accruals_order_ck" CHECK ("accrued_at" IS NULL OR "accrued_at" >= "created_at")
);

CREATE INDEX IF NOT EXISTS "p2p_affiliate_accruals_owed_idx"
  ON "p2p"."affiliate_accruals" ("created_at", "fee_event_id")
  WHERE "accrued_at" IS NULL;
