-- When the prices of a conditional order were last set. A stop outlives a freeze of its owner's account only if that was long enough before it
-- (src/venue/stop-in-a-freeze.ts), so the database alone writes it, whoever changes a row. Null: nothing has changed since it was made, or since the
-- last change before this column: then `updated_at` says it.
ALTER TABLE trade.user_venue_spot_conditionals ADD COLUMN IF NOT EXISTS terms_at timestamptz;

CREATE OR REPLACE FUNCTION trade.user_venue_spot_conditionals_terms() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.trigger_price IS DISTINCT FROM OLD.trigger_price OR NEW.limit_price IS DISTINCT FROM OLD.limit_price THEN
    NEW.terms_at := NEW.updated_at;
  ELSE
    NEW.terms_at := COALESCE(OLD.terms_at, OLD.updated_at);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER user_venue_spot_conditionals_terms_trg BEFORE UPDATE ON trade.user_venue_spot_conditionals
  FOR EACH ROW EXECUTE FUNCTION trade.user_venue_spot_conditionals_terms();
