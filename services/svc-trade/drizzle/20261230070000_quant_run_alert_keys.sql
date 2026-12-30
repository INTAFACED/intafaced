-- The key with which alerts from outside reach one run (src/quant/live-run/alerts.ts). Only its SHA-256 is kept, so nobody can read a key here.
-- One for a run: a new one takes the place of the last, and without a row no alert reaches it.
CREATE TABLE trade.quant_run_alert_keys (
  user_id text NOT NULL,
  run_id uuid NOT NULL,
  key_sha256 text NOT NULL UNIQUE CHECK (key_sha256 ~ '^[0-9a-f]{64}$'),
  made_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, run_id),
  FOREIGN KEY (user_id, run_id) REFERENCES trade.quant_signal_runs (user_id, run_id)
);
