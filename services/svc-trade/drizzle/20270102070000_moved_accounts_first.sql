-- When somebody saw at the exchange that this account's open trades changed while nobody was told of a fill. Blank: nothing waits. It stands here so that a restart
-- doesn't lose who has to be looked at first (src/venue/balance-watch.ts).
ALTER TABLE trade.user_venue_balance_watch_accounts ADD COLUMN IF NOT EXISTS moved_at timestamptz;
