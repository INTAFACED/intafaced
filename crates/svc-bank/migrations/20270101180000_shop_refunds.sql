-- A shop gives back a sale, all or a part. Its rupiah go back to the partner, and whoever paid gets the dollars they paid, never another day's rate.
CREATE TABLE bank.shop_refunds (
  user_id text NOT NULL,
  id uuid NOT NULL,
  sale uuid NOT NULL,
  ref uuid NOT NULL UNIQUE,
  paid uuid NOT NULL REFERENCES bank.bank_orders(id),
  minor bigint NOT NULL CHECK (minor > 0),
  cents bigint NOT NULL CHECK (cents >= 0),
  made_ms bigint NOT NULL,
  refused_ms bigint,
  gave_ms bigint,
  back_ms bigint,
  retry_ms bigint NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, sale) REFERENCES bank.till_sales(user_id, id),
  CHECK (refused_ms IS NULL OR gave_ms IS NULL),
  CHECK (back_ms IS NULL OR gave_ms IS NOT NULL)
);
CREATE INDEX shop_refunds_of_payment ON bank.shop_refunds(paid);
CREATE INDEX shop_refunds_open ON bank.shop_refunds(retry_ms) WHERE refused_ms IS NULL AND back_ms IS NULL;
COMMENT ON COLUMN bank.shop_refunds.ref IS 'the number the partner knows it by, written down before it is asked and never another one';
COMMENT ON COLUMN bank.shop_refunds.paid IS 'the payment whose dollars come back';
COMMENT ON COLUMN bank.shop_refunds.gave_ms IS 'when the partner had the rupiah back: until then nobody knows, and nothing is given to whoever paid';
