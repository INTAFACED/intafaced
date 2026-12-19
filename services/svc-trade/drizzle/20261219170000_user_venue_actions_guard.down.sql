CREATE OR REPLACE FUNCTION trade.user_venue_actions_write_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_actions: a prepared action is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.business_key IS DISTINCT FROM OLD.business_key
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.prepared IS DISTINCT FROM OLD.prepared OR NEW.digest IS DISTINCT FROM OLD.digest
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.builder_fee_bases IS DISTINCT FROM OLD.builder_fee_bases
     OR (OLD.signature IS NOT NULL AND (NEW.signature IS DISTINCT FROM OLD.signature OR NEW.signed_at IS DISTINCT FROM OLD.signed_at)) THEN
    RAISE EXCEPTION 'trade.user_venue_actions: only the first signature and the latest answer may be written.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
ALTER TABLE trade.user_venue_actions DROP COLUMN IF EXISTS guard;
