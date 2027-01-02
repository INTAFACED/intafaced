-- Somebody who sells here makes a bill in rupiah, and its shop code can be paid once. Nothing here says what the customer paid with.
CREATE TABLE bank.till_shops (
  user_id text PRIMARY KEY,
  owner uuid NOT NULL UNIQUE
);
CREATE TABLE bank.till_sales (
  id uuid NOT NULL,
  user_id text NOT NULL REFERENCES bank.till_shops(user_id),
  bill text NOT NULL UNIQUE,
  minor bigint NOT NULL CHECK (minor > 0),
  what text NOT NULL,
  name text NOT NULL,
  code text,
  made_ms bigint NOT NULL,
  arrived_ms bigint,
  receipt text,
  PRIMARY KEY (user_id, id),
  CHECK ((arrived_ms IS NULL) = (receipt IS NULL))
);
CREATE INDEX till_sales_newest ON bank.till_sales(user_id, made_ms DESC);
COMMENT ON COLUMN bank.till_shops.owner IS 'the only name the partner knows this shop by';
COMMENT ON COLUMN bank.till_sales.code IS 'null until the partner has answered: asked again for the same bill, it gives the same code';
COMMENT ON COLUMN bank.till_sales.receipt IS 'the number that stands on the receipt of the customer too';
