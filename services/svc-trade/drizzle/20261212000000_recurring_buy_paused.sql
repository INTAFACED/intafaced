-- trade.recurring_buy_rules · a person may pause a recurring buy and resume it (issue 15209). A paused rule buys
-- nothing and keeps its agent permission; resuming it buys on the next date still ahead, never on a date it missed.
-- Reversal: 20261212000000_recurring_buy_paused.down.sql

ALTER TABLE trade.recurring_buy_rules DROP CONSTRAINT IF EXISTS recurring_buy_rules_status_ck;
ALTER TABLE trade.recurring_buy_rules ADD CONSTRAINT recurring_buy_rules_status_ck
  CHECK (status IN ('signing', 'active', 'suspended_insufficient_funds', 'paused', 'completed', 'terminated'));
