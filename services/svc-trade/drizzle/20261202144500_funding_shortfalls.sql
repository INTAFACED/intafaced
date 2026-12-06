CREATE TABLE IF NOT EXISTS "trade"."funding_shortfalls" (
  "period_id"         text NOT NULL,
  "market_id"         text NOT NULL,
  "payer_position_id" text NOT NULL,
  "payee_position_id" text NOT NULL,
  "reason"            text NOT NULL CHECK ("reason" IN ('margin_capped', 'ledger_insufficient_funds')),
  "shortfall_amount"  numeric(38, 18) NOT NULL CHECK ("shortfall_amount" > 0),
  "recorded_at"       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("period_id", "payer_position_id", "payee_position_id", "reason")
);

CREATE INDEX IF NOT EXISTS "funding_shortfalls_market_idx"
  ON "trade"."funding_shortfalls" ("market_id", "recorded_at" DESC);
