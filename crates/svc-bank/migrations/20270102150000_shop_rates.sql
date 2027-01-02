-- What a dollar is worth in rupiah on a market that the partner has no part in, so that no partner can hide a margin in its own rate.
CREATE TABLE bank.shop_rates (
  asked_ms bigint PRIMARY KEY,
  traded_ms bigint NOT NULL,
  bid bigint NOT NULL CHECK (bid > 0),
  ask bigint NOT NULL CHECK (ask >= bid),
  steady bigint NOT NULL CHECK (steady > 0)
);
COMMENT ON COLUMN bank.shop_rates.asked_ms IS 'when we asked: a rate is never younger than this';
COMMENT ON COLUMN bank.shop_rates.traded_ms IS 'the market''s own time of its last trade';
COMMENT ON COLUMN bank.shop_rates.bid IS 'hundredths of a rupiah for one dollar';
COMMENT ON COLUMN bank.shop_rates.steady IS 'the rate that prices are worked out with: it follows in steps, so a price stays the same between the screen and the yes';
-- The rate a payment was held against when it started, and when that was asked. Null: from before there was one.
ALTER TABLE bank.shop_payments ADD COLUMN market bigint, ADD COLUMN market_ms bigint;
COMMENT ON COLUMN bank.shop_payments.market IS 'hundredths of a rupiah for one dollar';
