-- trade.user_venue_algo_orders: claim a due slice (`active` -> `sending`) before it is signed and sent, and hold a
-- cancel that arrives mid-slice (`sending` -> `cancelling`) until that claimed slice settles (`cancelled`).
-- Reversal: 20261203155546_user_venue_algo_sending.down.sql

ALTER TABLE trade.user_venue_algo_orders DROP CONSTRAINT IF EXISTS user_venue_algo_orders_status_ck;
ALTER TABLE trade.user_venue_algo_orders ADD CONSTRAINT user_venue_algo_orders_status_ck
  CHECK (status IN ('active', 'sending', 'cancelling', 'cancelled', 'completed', 'failed'));

DROP INDEX IF EXISTS trade.user_venue_algo_orders_live_idx;
CREATE INDEX IF NOT EXISTS user_venue_algo_orders_live_idx
  ON trade.user_venue_algo_orders (status) WHERE status IN ('active', 'sending', 'cancelling');
