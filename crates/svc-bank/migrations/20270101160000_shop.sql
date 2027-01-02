-- A shop says what its customers read before they pay: its name and its town. The partner that pays it gives it a national number for them.
-- Whoever sold before this names the shop first. Their sales stay as they are.
ALTER TABLE bank.till_shops
  ADD COLUMN name text,
  ADD COLUMN city text,
  ADD COLUMN number text,
  ADD CHECK ((name IS NULL) = (city IS NULL) AND (name IS NULL) = (number IS NULL));
