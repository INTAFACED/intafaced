-- A card that its owner shared. Whoever holds it can take its limit out of the owner's wallet each day without us, so for as long as it lives that much
-- counts for the owner's day, and what was paid with it counts as it went.
CREATE TABLE money.cards (
  id text PRIMARY KEY CHECK (id ~ '^0x[0-9a-f]{64}$'),
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  slot text NOT NULL CHECK (slot ~ '^0x[0-9a-f]{64}$'),
  UNIQUE (wallet, slot),
  user_id uuid NOT NULL,
  -- As the network's last final block shows it. Empty: nobody has made it yet.
  units numeric(38, 0) CHECK (units > 0),
  -- Every payment up to this block is written down for good.
  looked bigint NOT NULL,
  -- It never pays again: ended, or never made and too late for it.
  over_at timestamptz
);
CREATE INDEX cards_user ON money.cards (user_id);
CREATE INDEX cards_open ON money.cards (looked) WHERE over_at IS NULL;
CREATE TABLE money.card_payments (
  card text NOT NULL REFERENCES money.cards (id),
  -- The number of whoever held it, which the token takes once.
  nonce text NOT NULL CHECK (nonce ~ '^0x[0-9a-f]{64}$'),
  PRIMARY KEY (card, nonce),
  pay_to text NOT NULL CHECK (pay_to ~ '^0x[0-9a-f]{40}$'),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  at bigint NOT NULL,
  -- Nothing can take it back any more.
  sure boolean NOT NULL
);

-- An owner's yes to a payment that somebody else signs with their card. Its number is that payment's. What the wallet itself signs under the same number, to
-- the same contract and for as much, is another thing.
ALTER TABLE money.signatures ADD COLUMN yes boolean NOT NULL DEFAULT false;
ALTER TABLE money.signatures DROP CONSTRAINT signatures_once;
ALTER TABLE money.signatures ADD CONSTRAINT signatures_once UNIQUE NULLS NOT DISTINCT (wallet, nonce, pay_to, units, valid_from, dies_at, yes);
