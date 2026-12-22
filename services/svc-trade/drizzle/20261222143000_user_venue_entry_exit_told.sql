-- trade.user_venue_entry_exits.told_at · when the person was told, away from the desk, that an exit failed
-- (src/venue/entry-exits.ts). Reversal: 20261222143000_user_venue_entry_exit_told.down.sql
--
-- A failure is written first and told after, so a row that failed with no told_at is sent again on the next pass. Failures
-- from before this column count as told: they are old news, and the desk already showed them.

ALTER TABLE trade.user_venue_entry_exits ADD COLUMN IF NOT EXISTS told_at timestamptz;
UPDATE trade.user_venue_entry_exits SET told_at = updated_at WHERE status = 'failed' AND told_at IS NULL;
CREATE INDEX IF NOT EXISTS user_venue_entry_exits_untold_idx
  ON trade.user_venue_entry_exits (updated_at) WHERE status = 'failed' AND told_at IS NULL;
