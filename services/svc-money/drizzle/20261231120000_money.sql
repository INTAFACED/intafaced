-- What somebody has promised away from their own wallet, whichever part of the app they promised it in. Nothing here is a balance: what a wallet has,
-- only the network says, and a promise ends only with what the network shows.
CREATE TABLE money.promises (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The part of the app that took it, and what it calls it. The same business is the same promise, however often it is asked.
  room text NOT NULL,
  key text NOT NULL,
  user_id uuid NOT NULL,
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  -- As it was signed last, and every amount that was ever signed under its number: each of those signatures stays good at the token.
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  signed numeric(38, 0)[] NOT NULL CHECK (units = ANY (signed)),
  pay_to text NOT NULL CHECK (pay_to ~ '^0x[0-9a-f]{40}$'),
  to_user uuid,
  -- The token takes this number once from this wallet, so it is what the promise is proven by.
  nonce text NOT NULL CHECK (nonce ~ '^0x[0-9a-f]{64}$'),
  -- By the network's clock, in seconds: strictly after the one and strictly before the other. Empty: at once.
  valid_from bigint,
  dies_at bigint NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  payee text,
  -- The key of the payment that this one gives back.
  refunds text,
  -- It was signed before promises were kept here, so nobody judged it.
  carried boolean NOT NULL,
  taken_at timestamptz NOT NULL,
  -- What the network said last about its number. It can go away again, until `ended` is written.
  seen text CHECK (seen IN ('moved', 'stopped')),
  seen_tx text,
  seen_log int,
  -- What really moved.
  seen_units numeric(38, 0),
  seen_block bigint,
  seen_block_hash text,
  seen_at bigint,
  ended text CHECK (ended IN ('final', 'stopped', 'ran_out', 'never_signed')),
  UNIQUE (room, key),
  UNIQUE (wallet, nonce),
  CHECK (valid_from IS NULL OR valid_from < dies_at),
  CHECK ((seen IS NULL) = (seen_block IS NULL) AND (seen_block IS NULL) = (seen_block_hash IS NULL)),
  CHECK ((seen IS NOT DISTINCT FROM 'moved') = (seen_tx IS NOT NULL) AND (seen_tx IS NULL) = (seen_log IS NULL) AND (seen_tx IS NULL) = (seen_at IS NULL)
    AND (seen_tx IS NULL) = (seen_units IS NULL)),
  CHECK (seen_units IS NULL OR seen_units = ANY (signed)),
  CHECK (ended IS DISTINCT FROM 'final' OR seen = 'moved'),
  CHECK (ended NOT IN ('stopped') OR seen = 'stopped'),
  CHECK (ended NOT IN ('ran_out', 'never_signed') OR seen IS NULL)
);
CREATE INDEX promises_open ON money.promises (taken_at) WHERE ended IS NULL;
CREATE INDEX promises_wallet ON money.promises (wallet, taken_at DESC);
CREATE INDEX promises_refunds ON money.promises (room, refunds) WHERE refunds IS NOT NULL;

-- The parts of the app that have said everything they had promised before. Until all of them have, nobody gets a yes.
CREATE TABLE money.carried (
  room text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);
