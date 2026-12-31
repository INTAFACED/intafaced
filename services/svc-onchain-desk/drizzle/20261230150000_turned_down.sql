-- Signed orders that we turned down, a few of the newest for each wallet. Their permission was given before we said no, so what is left of it is ours and not
-- another app's. The signature isn't kept, and nothing is ever placed from here.
CREATE TABLE onchain_desk.turned_down (
  uid text PRIMARY KEY,
  wallet text NOT NULL,
  sell_token text NOT NULL,
  sell_units numeric(78, 0) NOT NULL CHECK (sell_units > 0),
  at_time bigint NOT NULL
);
CREATE INDEX turned_down_wallet ON onchain_desk.turned_down (wallet, at_time DESC);
