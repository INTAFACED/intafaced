-- A NULL price tolerance is an existing spot schedule. A paused schedule is still live for freeze and revoke.
ALTER TABLE trade.user_venue_algo_orders
  ADD COLUMN IF NOT EXISTS spread_bps integer CHECK (spread_bps BETWEEN 1 AND 300),
  ADD COLUMN IF NOT EXISTS vary_size boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;
