-- The national number behind a shop's name. A sticker put over the real one says the same name and town, and pays somebody else.
ALTER TABLE bank.test_payees ADD COLUMN city text, ADD COLUMN number text;
CREATE FUNCTION bank.shop_key(name text, city text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT translate(regexp_replace(lower(regexp_replace(name, '^Simulated ', '') || '|' || city), '[^a-z0-9|]', '', 'g'), '01l5', 'oiis')
$$;
COMMENT ON FUNCTION bank.shop_key IS 'the same for names that read the same: no case, no spaces or signs, and no zero that looks like an O';
CREATE INDEX test_payees_by_shop ON bank.test_payees(bank.shop_key(name, city)) WHERE shop AND number IS NOT NULL;
CREATE INDEX till_shops_by_shop ON bank.till_shops(bank.shop_key(name, city)) WHERE number IS NOT NULL;
