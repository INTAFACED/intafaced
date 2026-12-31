-- trade.trade_notes · why a person took a trade, in their own words, and the name of its setup (src/venue/trade-notes.ts)
--
-- One row for one trade of one of their accounts. Only that person reads or changes it. No money moves by it.

CREATE TABLE IF NOT EXISTS trade.trade_notes (
  user_id text NOT NULL,
  account text NOT NULL,
  trade_id text NOT NULL,
  market text NOT NULL,
  setup text CHECK (setup IS NULL OR char_length(setup) BETWEEN 1 AND 80),
  words text NOT NULL CHECK (char_length(words) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  written_at timestamptz(3) NOT NULL,
  PRIMARY KEY (user_id, account, trade_id)
);
