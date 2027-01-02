ALTER TABLE trade.user_venue_algo_orders
  ADD COLUMN IF NOT EXISTS spread_stop numeric,
  ADD COLUMN IF NOT EXISTS spread_worst numeric,
  ADD CONSTRAINT spread_stop_complete CHECK (
    (spread_stop IS NULL AND spread_worst IS NULL) OR
    (spread_bps IS NOT NULL AND spread_stop IS NOT NULL AND spread_worst IS NOT NULL AND spread_stop > 0 AND spread_worst > 0)
  );
