-- A shop is paid by the code at its till, once and there. It is no payee to send a later bill to.
ALTER TABLE bank.test_payees ADD COLUMN shop boolean NOT NULL DEFAULT false;
CREATE TABLE bank.shop_payments (
  plan uuid PRIMARY KEY REFERENCES bank.bank_plans(id),
  user_id text NOT NULL,
  code text NOT NULL,
  once boolean NOT NULL
);
CREATE INDEX shop_payments_by_code ON bank.shop_payments(user_id, code) WHERE once;
COMMENT ON COLUMN bank.shop_payments.code IS 'what the shop shows: the partner reads the shop and the amount from it again before it pays';
COMMENT ON COLUMN bank.shop_payments.once IS 'this code is one bill, so one person pays it at most once';
