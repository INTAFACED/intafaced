-- `own_send`: whoever pays sends it from their own wallet and pays the network's fee. We hold what they signed and never send it.
-- `agreed`: they said yes to it in another part of the app, so no signature of it lies here. What becomes of it is read from the network like any other.
ALTER TABLE get_paid.payments ADD COLUMN own_send boolean NOT NULL DEFAULT false;
ALTER TABLE get_paid.payments ADD COLUMN agreed boolean NOT NULL DEFAULT false;
-- What the seller's own wallet signed about the offer: how much, for what and to where. A page checks it, so nobody on the way can change it.
ALTER TABLE get_paid.offers ADD COLUMN signed text;

-- What was let go of real money, for the lock that two founders open (packages/real-money-lock). On a test network nothing is ever written here.
CREATE TABLE get_paid.real_money_taken (
  purpose text NOT NULL,
  key text NOT NULL,
  account text NOT NULL,
  usd numeric(38, 18) NOT NULL CHECK (usd > 0),
  at_ms bigint NOT NULL,
  PRIMARY KEY (purpose, key)
);
CREATE INDEX real_money_taken_at ON get_paid.real_money_taken (purpose, at_ms);
