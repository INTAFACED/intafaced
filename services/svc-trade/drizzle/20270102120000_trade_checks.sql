-- trade.trade_checks · a person's own checklist as it stood when they sent an order (src/venue/trade-checks.ts)
--
-- One row for one press. Only that person reads it, and nobody changes it. No money moves by it.

CREATE TABLE IF NOT EXISTS trade.trade_checks (
  user_id text NOT NULL,
  id uuid NOT NULL,
  account text NOT NULL,
  market text NOT NULL,
  ticked text[] NOT NULL,
  left_open text[] NOT NULL,
  sent_at timestamptz(3) NOT NULL,
  PRIMARY KEY (user_id, id),
  CHECK (cardinality(ticked) + cardinality(left_open) BETWEEN 1 AND 16)
);
CREATE INDEX IF NOT EXISTS trade_checks_newest ON trade.trade_checks (user_id, account, sent_at DESC);
