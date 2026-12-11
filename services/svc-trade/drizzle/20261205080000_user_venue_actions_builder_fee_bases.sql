-- trade.user_venue_actions · each order's undiscounted builder fee, kept with its key (#13295)
-- Reversal: 20261205080000_user_venue_actions_builder_fee_bases.down.sql
--
-- `builder_fee_bases`: our builder fee on each order of the action before a rank or coupon discount, by the order's
-- client key, as decimal strings, as it stood when the action was prepared. A retry of the key compares this with the
-- fee in force now: equal, the stored order is the answer whatever the person's rank reads now; different, our builder
-- fee changed. Null on a row stored before it was kept. Not a balance; written once with the row (the trigger below).
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS builder_fee_bases jsonb;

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
