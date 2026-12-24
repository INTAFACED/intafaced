-- Two moments a person's own trading rules keep (src/venue/daily-loss-limit.ts, src/venue/cool-down.ts).
--
-- reached_at: when a day's loss was first seen to reach a limit that stops new trades. The rest of that UTC day stays closed to them.
-- held_until: a person asked for no new trades until then. It is only ever moved later.
ALTER TABLE trade.user_venue_daily_loss_limits ADD COLUMN IF NOT EXISTS reached_at timestamptz;
ALTER TABLE trade.user_venue_cool_downs ADD COLUMN IF NOT EXISTS held_until timestamptz;
