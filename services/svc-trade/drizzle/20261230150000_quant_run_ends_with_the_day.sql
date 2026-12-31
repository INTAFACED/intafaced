-- One more end of a run: the person's own limit for the day was reached (src/quant/live-run/signal-runs.ts).
ALTER TABLE trade.quant_live_runs DROP CONSTRAINT quant_live_runs_reason_ck;
ALTER TABLE trade.quant_live_runs ADD CONSTRAINT quant_live_runs_reason_ck CHECK (end_reason IS NULL OR end_reason IN (
  'user_stop', 'liquidated', 'attempts_exhausted', 'account_frozen', 'daily_loss', 'total_loss', 'person_daily_loss', 'unprotected',
  'strategy_failed', 'service_away'));
