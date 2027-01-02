-- intafaced:destructive nothing stored is lost: three columns may now be empty, and two checks allow what they refused before
-- A run that follows a trader (src/quant/live-run/trader-copy.ts): svc-follow says what to hold, in many markets, and the run sends it inside its limits.
--
-- follow_id: the follow it carries out. `strategy` keeps the verdict and the terms its person said yes to. per_market: how much it may hold in one market,
-- against the smaller of what its account is worth and the money that was named. end_words: why it ended, in the words of whoever knew.
-- trader: their whole address, in small letters. holds_trader: the same until the run is over and its account was seen empty, so nobody has two copies
-- of one trader, whatever tabs and devices do, and however the first one ended. money: what the person named. trader_seen_at: up to when what they do
-- is known, so that a restart goes on counting a silence. follow_told_at: when svc-follow heard that it is over, so that others can be given its place.
-- quant_run_copied: what became of a trade of theirs, where its order alone doesn't say it: nothing was sent, or less than their part.
ALTER TABLE trade.quant_signal_runs
  ADD COLUMN follow_id uuid,
  ADD COLUMN per_market numeric(38,18) CHECK (per_market > 0),
  ADD COLUMN trader text CHECK (trader ~ '^0x[0-9a-f]{40}$'),
  ADD COLUMN holds_trader text CHECK (holds_trader = trader),
  ADD COLUMN money numeric(38,18) CHECK (money > 0),
  ADD COLUMN trader_seen_at timestamptz,
  ADD COLUMN follow_told_at timestamptz,
  ADD COLUMN end_words text,
  ALTER COLUMN symbol DROP NOT NULL,
  ALTER COLUMN interval_ms DROP NOT NULL,
  ALTER COLUMN order_value DROP NOT NULL,
  DROP CONSTRAINT quant_signal_runs_source_check,
  ADD CONSTRAINT quant_signal_runs_source_check CHECK (
    CASE source
      WHEN 'trader' THEN follow_id IS NOT NULL AND trader IS NOT NULL AND money IS NOT NULL AND per_market IS NOT NULL AND strategy IS NOT NULL
        AND symbol IS NULL AND interval_ms IS NULL AND order_value IS NULL AND ends_at IS NULL
      ELSE source IN ('strategy', 'alert') AND follow_id IS NULL AND trader IS NULL AND money IS NULL AND per_market IS NULL
        AND symbol IS NOT NULL AND interval_ms IS NOT NULL AND order_value IS NOT NULL
    END);
CREATE UNIQUE INDEX quant_signal_runs_one_copy_ux ON trade.quant_signal_runs (user_id, holds_trader) WHERE holds_trader IS NOT NULL;

CREATE TABLE trade.quant_run_copied (
  user_id text NOT NULL,
  run_id uuid NOT NULL,
  trade_id text NOT NULL,
  symbol text NOT NULL,
  at timestamptz NOT NULL,
  is_sent boolean NOT NULL,
  why text NOT NULL,
  PRIMARY KEY (user_id, run_id, trade_id),
  FOREIGN KEY (user_id, run_id) REFERENCES trade.quant_signal_runs (user_id, run_id)
);

ALTER TABLE trade.quant_live_runs DROP CONSTRAINT quant_live_runs_reason_ck;
ALTER TABLE trade.quant_live_runs ADD CONSTRAINT quant_live_runs_reason_ck CHECK (end_reason IS NULL OR end_reason IN (
  'user_stop', 'liquidated', 'attempts_exhausted', 'account_frozen', 'daily_loss', 'total_loss', 'person_daily_loss', 'unprotected',
  'strategy_failed', 'day_unread', 'service_away', 'end_time', 'trader_over', 'trader_unread'));
