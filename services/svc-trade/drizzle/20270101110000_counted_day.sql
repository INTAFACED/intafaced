-- The last day that was counted whole for an account with a limit (src/venue/own-rule-watch.ts), as exact text. After a restart the watch
-- goes on from there, so nobody waits until every fill of everybody was read again.
ALTER TABLE trade.user_venue_daily_loss_limits ADD COLUMN IF NOT EXISTS counted_day text;
