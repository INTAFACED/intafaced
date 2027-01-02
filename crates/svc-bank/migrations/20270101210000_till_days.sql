-- A shop's closed days, numbered from one. A day is what came and went since the one before it, whatever the calendar says.
CREATE TABLE bank.till_days (
  user_id text NOT NULL REFERENCES bank.till_shops(user_id),
  no integer NOT NULL CHECK (no > 0),
  id uuid NOT NULL,
  closed_ms bigint NOT NULL,
  sales integer NOT NULL,
  gross bigint NOT NULL,
  fee bigint NOT NULL,
  back bigint NOT NULL,
  PRIMARY KEY (user_id, no),
  UNIQUE (user_id, id)
);
ALTER TABLE bank.till_sales ADD COLUMN day integer;
ALTER TABLE bank.till_sales ADD CONSTRAINT till_sales_day FOREIGN KEY (user_id, day) REFERENCES bank.till_days(user_id, no);
ALTER TABLE bank.shop_refunds ADD COLUMN day integer;
ALTER TABLE bank.shop_refunds ADD CONSTRAINT shop_refunds_day FOREIGN KEY (user_id, day) REFERENCES bank.till_days(user_id, no);
CREATE INDEX till_sales_arrived ON bank.till_sales(user_id, arrived_ms) WHERE arrived_ms IS NOT NULL;
COMMENT ON COLUMN bank.till_sales.day IS 'the closed day this sale is on, which it never leaves';
