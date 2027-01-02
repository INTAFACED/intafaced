-- One payment that a wallet we made has signed for others to hand in, counted from the moment it may be signed. A part of the app that takes a promise
-- for the same number later speaks for it, so it counts once.
CREATE TABLE money.signatures (
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  nonce text NOT NULL CHECK (nonce ~ '^0x[0-9a-f]{64}$'),
  PRIMARY KEY (wallet, nonce),
  user_id uuid NOT NULL,
  -- The highest that was asked for under this number, the earliest that any of them begins, and the latest that any of them ends. Only one can ever go.
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  valid_from bigint,
  dies_at bigint NOT NULL,
  pay_to text NOT NULL CHECK (pay_to ~ '^0x[0-9a-f]{40}$'),
  -- No more than whoever gets it once paid to this wallet, so it counts nothing. A promise for it says for itself whether it is one.
  gives_back boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  -- A final block shows that nobody handed it in while it was good, so it counts nothing any more.
  over_at timestamptz
);
CREATE INDEX signatures_user ON money.signatures (user_id, at DESC);
CREATE INDEX signatures_open ON money.signatures (dies_at) WHERE over_at IS NULL;
