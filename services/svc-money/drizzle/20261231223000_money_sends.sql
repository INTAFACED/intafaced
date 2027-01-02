-- What a wallet that we made was allowed to send by itself, without a promise: a plain transfer to an address. It only counts for the day. Under one number
-- of a wallet only one transaction can ever go, so the highest that was asked for under it counts, once.
CREATE TABLE money.sends (
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  number bigint NOT NULL CHECK (number >= 0),
  PRIMARY KEY (wallet, number),
  user_id uuid NOT NULL,
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  -- The last block that was final when it was first asked for. It can't have gone before.
  after_block bigint NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  -- What really left under this number, once a final block shows it. Empty: nobody knows yet, and all of it counts.
  went numeric(38, 0) CHECK (went >= 0)
);
CREATE INDEX sends_user ON money.sends (user_id, at DESC);
CREATE INDEX sends_open ON money.sends (at) WHERE went IS NULL;
