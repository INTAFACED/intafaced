-- A cashier asks the owner to give money of one sale back. It moves nothing: what went back stands with the refunds of that sale, and the first one
-- after it answers it.
CREATE TABLE bank.till_refund_asks (
  user_id text NOT NULL,
  id uuid NOT NULL,
  sale uuid NOT NULL,
  staff uuid NOT NULL REFERENCES bank.till_staff(id),
  minor bigint NOT NULL CHECK (minor > 0),
  asked_ms bigint NOT NULL,
  no_ms bigint,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, sale) REFERENCES bank.till_sales(user_id, id)
);
CREATE INDEX till_refund_asks_time ON bank.till_refund_asks(user_id, asked_ms);
COMMENT ON COLUMN bank.till_refund_asks.no_ms IS 'when the owner said no';
