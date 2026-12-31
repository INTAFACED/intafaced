-- When the person wants a run to end, independently of the venue permission. Existing runs have no chosen end.
ALTER TABLE trade.quant_signal_runs ADD COLUMN ends_at timestamptz;
ALTER TABLE trade.quant_live_runs DROP CONSTRAINT quant_live_runs_reason_ck;
ALTER TABLE trade.quant_live_runs ADD CONSTRAINT quant_live_runs_reason_ck CHECK (end_reason IS NULL OR end_reason IN (
  'user_stop', 'liquidated', 'attempts_exhausted', 'account_frozen', 'daily_loss', 'total_loss', 'person_daily_loss', 'unprotected',
  'strategy_failed', 'day_unread', 'service_away', 'end_time'));
