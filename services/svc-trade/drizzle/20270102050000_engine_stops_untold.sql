-- How much a stop on our engine left open when it gave up, written together with the failure, and when its person was told. Null: it gave up before this
-- column, or left nothing, so nobody is told of it now.
ALTER TABLE trade.user_venue_engine_protections
  ADD COLUMN IF NOT EXISTS unprotected numeric(78,18),
  ADD COLUMN IF NOT EXISTS told_at timestamptz;
ALTER TABLE trade.user_venue_engine_protections DROP CONSTRAINT IF EXISTS user_venue_engine_protections_unprotected_ck;
ALTER TABLE trade.user_venue_engine_protections
  ADD CONSTRAINT user_venue_engine_protections_unprotected_ck CHECK (unprotected IS NULL OR unprotected > 0);
CREATE INDEX IF NOT EXISTS user_venue_engine_protections_untold_idx ON trade.user_venue_engine_protections (updated_at, id)
  WHERE status = 'failed' AND unprotected IS NOT NULL AND told_at IS NULL;
-- An ended stop still never changes. The one thing written after it, once, is that the person was told what it left.
CREATE OR REPLACE FUNCTION trade.user_venue_engine_protections_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_engine_protections: a protection is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.owner IS DISTINCT FROM OLD.owner
     OR NEW.client_key IS DISTINCT FROM OLD.client_key OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.side IS DISTINCT FROM OLD.side OR NEW.quantity IS DISTINCT FROM OLD.quantity
     OR NEW.trigger_source IS DISTINCT FROM OLD.trigger_source OR NEW.trigger_price IS DISTINCT FROM OLD.trigger_price
     OR NEW.trailing_distance IS DISTINCT FROM OLD.trailing_distance OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.region IS DISTINCT FROM OLD.region
     OR (OLD.status IN ('fired', 'failed', 'cancelled')
         AND NOT (OLD.status = 'failed' AND OLD.unprotected IS NOT NULL AND OLD.told_at IS NULL AND NEW.told_at IS NOT NULL
                  AND (to_jsonb(NEW) - 'told_at') = (to_jsonb(OLD) - 'told_at'))) THEN
    RAISE EXCEPTION 'trade.user_venue_engine_protections: only a live protection changes, and only its state.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
