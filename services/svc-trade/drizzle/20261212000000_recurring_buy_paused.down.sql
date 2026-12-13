-- Reverses 20261212000000_recurring_buy_paused.sql: a paused rule is ended, then the status check loses 'paused'.
UPDATE trade.recurring_buy_rules SET status = 'terminated', status_reason = 'user_end', next_run_at = NULL WHERE status = 'paused';
ALTER TABLE trade.recurring_buy_rules DROP CONSTRAINT IF EXISTS recurring_buy_rules_status_ck;
ALTER TABLE trade.recurring_buy_rules ADD CONSTRAINT recurring_buy_rules_status_ck
  CHECK (status IN ('signing', 'active', 'suspended_insufficient_funds', 'completed', 'terminated'));
