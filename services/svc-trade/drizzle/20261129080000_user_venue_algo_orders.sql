-- trade.user_venue_algo_orders · a person's TWAP on their own venue account, run by our engine (J-cex-spot-15 #6;
-- src/venue/venue-algo.ts). Reversal: 20261129080000_user_venue_algo_orders.down.sql
--
-- The venue runs no TWAP of its own that can wait for a trigger or be amended, so the schedule is held here: when its
-- trigger is reached (judged on the venue's last traded price), our engine sends each slice as one ordinary order on the
-- person's own venue account, signed by the spot-order agent key the person approved in their wallet (the agent
-- permission), under the business key `venue-algo:<owner>:<client_key>:<slice>`. Nothing here is a balance and nothing is
-- posted: the venue holds the funds; each slice is immediate-or-cancel, so none rests there for a cancel to find. A row is never deleted; only a live order's state, its
-- quantity down, its trigger while it waits and its slice progress change.

CREATE TABLE IF NOT EXISTS trade.user_venue_algo_orders (
  id uuid PRIMARY KEY,
  user_id text NOT NULL CONSTRAINT user_venue_algo_orders_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CONSTRAINT user_venue_algo_orders_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  -- The person's own client algo id: one order per id, so a replayed create is the same order.
  client_key text NOT NULL,
  kind text NOT NULL CONSTRAINT user_venue_algo_orders_kind_ck CHECK (kind = 'twap'),
  symbol text NOT NULL,
  side text NOT NULL CONSTRAINT user_venue_algo_orders_side_ck CHECK (side IN ('buy', 'sell')),
  total_qty numeric(78, 18) NOT NULL CONSTRAINT user_venue_algo_orders_qty_ck CHECK (total_qty > 0),
  duration_ms bigint NOT NULL CONSTRAINT user_venue_algo_orders_duration_ck CHECK (duration_ms > 0),
  slice_interval_ms bigint NOT NULL CONSTRAINT user_venue_algo_orders_interval_ck CHECK (slice_interval_ms > 0),
  lot_size numeric(78, 18) NOT NULL,
  -- Each slice's planned size, as decimal strings; the quantity left is planned again over the slices left on an amend.
  plan jsonb NOT NULL,
  -- The slice the engine sends next; slices before it were sent (or refused) under their keys.
  next_slice integer NOT NULL DEFAULT 0 CONSTRAINT user_venue_algo_orders_next_ck CHECK (next_slice >= 0),
  -- A null limit sends each slice as a market order at the owner's price protection.
  limit_price numeric(78, 18),
  trigger_price numeric(78, 18),
  -- Whether the trigger sits above the last trade it was judged on: it is reached when the last trade rises to it.
  trigger_above boolean,
  triggered_at timestamptz,
  agent_address text NOT NULL,
  -- The region of the request that made it: the engine checks trading from it again, with the live level, before it sends.
  region text NOT NULL,
  status text NOT NULL CONSTRAINT user_venue_algo_orders_status_ck
    CHECK (status IN ('active', 'cancelled', 'completed', 'failed')),
  failure text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS user_venue_algo_orders_client_uq ON trade.user_venue_algo_orders (user_id, owner, client_key);
CREATE INDEX IF NOT EXISTS user_venue_algo_orders_live_idx
  ON trade.user_venue_algo_orders (status) WHERE status = 'active';

-- Never deleted; a final state stays final; the terms that made it never change.
CREATE OR REPLACE FUNCTION trade.user_venue_algo_orders_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_algo_orders: an order is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.owner IS DISTINCT FROM OLD.owner
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.client_key IS DISTINCT FROM OLD.client_key
     OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.side IS DISTINCT FROM OLD.side
     OR NEW.duration_ms IS DISTINCT FROM OLD.duration_ms OR NEW.slice_interval_ms IS DISTINCT FROM OLD.slice_interval_ms
     OR NEW.lot_size IS DISTINCT FROM OLD.lot_size OR NEW.limit_price IS DISTINCT FROM OLD.limit_price
     OR NEW.agent_address IS DISTINCT FROM OLD.agent_address OR NEW.region IS DISTINCT FROM OLD.region
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.total_qty > OLD.total_qty OR NEW.next_slice < OLD.next_slice
     OR ((NEW.trigger_price IS DISTINCT FROM OLD.trigger_price OR NEW.trigger_above IS DISTINCT FROM OLD.trigger_above)
         AND OLD.triggered_at IS NOT NULL)
     OR OLD.status IN ('cancelled', 'completed', 'failed') THEN
    RAISE EXCEPTION 'trade.user_venue_algo_orders: only a live order changes: its state, its quantity down, its trigger while it waits and its progress.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS user_venue_algo_orders_once_trg ON trade.user_venue_algo_orders;
CREATE TRIGGER user_venue_algo_orders_once_trg
  BEFORE UPDATE OR DELETE ON trade.user_venue_algo_orders
  FOR EACH ROW EXECUTE FUNCTION trade.user_venue_algo_orders_once();
