-- Reverses 20261203155546_user_venue_algo_sending.sql. Rows in `sending` or `cancelling` hold a claimed slice and are
-- never silently discarded to fit the older check.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM trade.user_venue_algo_orders WHERE status IN ('sending', 'cancelling')) THEN
    RAISE EXCEPTION 'trade.user_venue_algo_orders holds orders in sending or cancelling; settle them before reversing';
  END IF;
END;
$$;

DROP INDEX IF EXISTS trade.user_venue_algo_orders_live_idx;
CREATE INDEX IF NOT EXISTS user_venue_algo_orders_live_idx
  ON trade.user_venue_algo_orders (status) WHERE status = 'active';

ALTER TABLE trade.user_venue_algo_orders DROP CONSTRAINT IF EXISTS user_venue_algo_orders_status_ck;
ALTER TABLE trade.user_venue_algo_orders ADD CONSTRAINT user_venue_algo_orders_status_ck
  CHECK (status IN ('active', 'cancelled', 'completed', 'failed'));
