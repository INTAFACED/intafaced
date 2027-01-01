-- How much of a coin a stop that gave up left without it, written together with the failure, and when its person was told. Null: it gave up before this
-- column, or left nothing, so nobody is told of it now.
ALTER TABLE trade.user_venue_spot_conditionals
  ADD COLUMN IF NOT EXISTS unprotected numeric(78,18),
  ADD COLUMN IF NOT EXISTS told_at timestamptz;
ALTER TABLE trade.user_venue_spot_conditionals DROP CONSTRAINT IF EXISTS user_venue_spot_conditionals_unprotected_ck;
ALTER TABLE trade.user_venue_spot_conditionals
  ADD CONSTRAINT user_venue_spot_conditionals_unprotected_ck CHECK (unprotected IS NULL OR unprotected > 0);
CREATE INDEX IF NOT EXISTS user_venue_spot_conditionals_untold_idx ON trade.user_venue_spot_conditionals (updated_at, id)
  WHERE status = 'failed' AND unprotected IS NOT NULL AND told_at IS NULL;
