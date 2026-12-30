-- One use of an account at a time (src/quant/live-run/signal-store.ts): a move of its money home, or a start that is being given it. `taken_by` is that
-- press or that start. 'waiting': no press is at it, and a move that was signed has no answer yet. From here on trade.quant_signal_runs.moves_money_since
-- is no longer read.
CREATE TABLE trade.quant_account_holds (
  account text PRIMARY KEY,
  user_id text NOT NULL,
  taken_by text NOT NULL,
  moves_money boolean NOT NULL,
  since timestamptz NOT NULL
);
