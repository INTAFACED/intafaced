-- Reversal of 20261201025955_notify_alert_venue_market.sql. Refuses while any alert names a venue market: without the kind its
-- symbol would read as one of our own market ids and be marked from our own ticker, and deleting a person's alert is not a
-- reversal. Cancel or delete those alerts first. Run again once the column is gone, it does nothing.
DO $$
DECLARE
  venue_alerts boolean := false;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = '"notify"."price_alerts"'::regclass AND attname = 'market_kind' AND NOT attisdropped
  ) THEN
    -- Dynamic, so the reference to the column is only planned while it exists.
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM "notify"."price_alerts" WHERE "market_kind" = ''venue'')' INTO venue_alerts;
  END IF;
  IF venue_alerts THEN
    RAISE EXCEPTION 'notify.price_alerts holds alerts on venue markets; remove them before reversing 20261201025955_notify_alert_venue_market';
  END IF;
END $$;
ALTER TABLE "notify"."price_alerts" DROP CONSTRAINT IF EXISTS "price_alerts_market_kind_ck";
ALTER TABLE "notify"."price_alerts" DROP COLUMN IF EXISTS "market_kind";
