-- What of a payment at a till is ours. It stands in the one total the customer sees and pays: the partner is sent the rest. A partner has to allow it.
ALTER TABLE bank.shop_payments ADD COLUMN ours bigint NOT NULL DEFAULT 0 CHECK (ours >= 0);
COMMENT ON COLUMN bank.shop_payments.ours IS 'cents of the plan''s debit, set once when it is written, so a second press asks for the same price';
CREATE TABLE bank.shop_guests (
  user_id text PRIMARY KEY,
  trades boolean NOT NULL,
  asked_ms bigint NOT NULL
);
COMMENT ON TABLE bank.shop_guests IS 'whether somebody who pays in shops also traded here in the last 30 days, as the trading service last said. No row: nobody could say';
