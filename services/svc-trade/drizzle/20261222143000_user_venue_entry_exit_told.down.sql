-- Reverses 20261222143000_user_venue_entry_exit_told.sql.
DROP INDEX IF EXISTS trade.user_venue_entry_exits_untold_idx;
ALTER TABLE trade.user_venue_entry_exits DROP COLUMN IF EXISTS told_at;
