-- The first price this runner read for a possible opening. No separate feed and no writes to orders.
CREATE TABLE trade.quant_signal_quotes (
  user_id text NOT NULL,
  run_id uuid NOT NULL,
  candle timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  quote jsonb NOT NULL,
  PRIMARY KEY (user_id, run_id, candle),
  FOREIGN KEY (user_id, run_id, candle) REFERENCES trade.quant_run_signals (user_id, run_id, candle) ON DELETE CASCADE
);
