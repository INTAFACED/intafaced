-- Cash at a shop's till. Nothing of it ever lies with a partner, so it stands beside what arrived and is never added into it.
-- One drawer is open at a time, from the first count in the morning until the day closes.
CREATE TABLE bank.till_drawers (
  user_id text NOT NULL REFERENCES bank.till_shops(user_id),
  no integer NOT NULL CHECK (no > 0),
  closed_ms bigint,
  day integer,
  PRIMARY KEY (user_id, no),
  FOREIGN KEY (user_id, day) REFERENCES bank.till_days(user_id, no),
  CHECK ((closed_ms IS NULL) = (day IS NULL))
);
CREATE UNIQUE INDEX till_drawers_open ON bank.till_drawers(user_id) WHERE closed_ms IS NULL;
CREATE UNIQUE INDEX till_drawers_day ON bank.till_drawers(user_id, day);

ALTER TABLE bank.till_sales ADD COLUMN given bigint;
ALTER TABLE bank.till_sales ADD CONSTRAINT till_sales_cash
  CHECK (given IS NULL OR (given >= minor AND code IS NULL AND arrived_ms IS NULL AND closed_ms IS NULL));
COMMENT ON COLUMN bank.till_sales.given IS 'paid in cash, with so much. Less the price, it is the change. Null: paid with a code';

-- What went into the drawer and out of it, in order. Lines are only ever added. The sum of them is what should lie there now.
CREATE TABLE bank.till_cash (
  user_id text NOT NULL,
  drawer integer NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('open', 'sale', 'back', 'count')),
  delta bigint NOT NULL,
  counted bigint CHECK (counted >= 0),
  sale uuid,
  staff uuid REFERENCES bank.till_staff(id),
  at_ms bigint NOT NULL,
  PRIMARY KEY (user_id, drawer, seq),
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, drawer) REFERENCES bank.till_drawers(user_id, no),
  FOREIGN KEY (user_id, sale) REFERENCES bank.till_sales(user_id, id),
  CHECK ((seq = 1) = (kind = 'open')),
  CHECK ((kind IN ('sale', 'back')) = (sale IS NOT NULL)),
  CHECK ((kind IN ('open', 'count')) = (counted IS NOT NULL)),
  CHECK (CASE kind WHEN 'open' THEN delta = counted WHEN 'sale' THEN delta > 0 WHEN 'back' THEN delta < 0 ELSE true END)
);
CREATE INDEX till_cash_sale ON bank.till_cash(user_id, sale) WHERE sale IS NOT NULL;
CREATE INDEX till_cash_time ON bank.till_cash(user_id, at_ms);
COMMENT ON COLUMN bank.till_cash.delta IS 'of a count: what was counted less what should have been there. So the sum goes on from what really lies there';
COMMENT ON COLUMN bank.till_cash.staff IS 'null: the owner';
