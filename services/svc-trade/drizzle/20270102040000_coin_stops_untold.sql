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
-- An ended order still never changes. The one thing written after it, once, is that the person was told what it left.
CREATE OR REPLACE FUNCTION trade.user_venue_spot_conditionals_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_spot_conditionals: an order is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.owner IS DISTINCT FROM OLD.owner
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.client_key IS DISTINCT FROM OLD.client_key
     OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.side IS DISTINCT FROM OLD.side
     OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.take_profit_price IS DISTINCT FROM OLD.take_profit_price
     OR NEW.entry_price IS DISTINCT FROM OLD.entry_price OR NEW.entry_tif IS DISTINCT FROM OLD.entry_tif
     OR NEW.close_price IS DISTINCT FROM OLD.close_price OR NEW.agent_address IS DISTINCT FROM OLD.agent_address
     OR NEW.region IS DISTINCT FROM OLD.region OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expire_at IS DISTINCT FROM OLD.expire_at
     OR (OLD.exit_quantity IS NOT NULL AND NEW.exit_quantity IS DISTINCT FROM OLD.exit_quantity)
     OR ((NEW.trigger_price IS DISTINCT FROM OLD.trigger_price OR NEW.limit_price IS DISTINCT FROM OLD.limit_price)
         AND OLD.status NOT IN ('armed', 'open', 'entry'))
     OR (OLD.status IN ('fired', 'filled', 'failed', 'cancelled', 'expired')
         AND NOT (OLD.status = 'failed' AND OLD.unprotected IS NOT NULL AND OLD.told_at IS NULL AND NEW.told_at IS NOT NULL
                  AND (to_jsonb(NEW) - 'told_at') = (to_jsonb(OLD) - 'told_at'))) THEN
    RAISE EXCEPTION 'trade.user_venue_spot_conditionals: only a live order changes, and only its state, a live stop''s prices or its exit size once.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
