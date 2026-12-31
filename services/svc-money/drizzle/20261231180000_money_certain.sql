-- What this service has proven about the network. One row, so that every copy of the service and every start goes on from the same point.
CREATE TABLE money.network (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  -- The last block that nothing can take back. Each one was proven to lie on the branch of the one before, and time never runs backwards.
  final_number bigint NOT NULL,
  final_hash text NOT NULL,
  final_time bigint NOT NULL,
  -- The latest time that any node has shown.
  newest_time bigint NOT NULL
);

-- Whose each wallet is, from the first thing that was promised from it. It never changes.
CREATE TABLE money.wallets (
  wallet text PRIMARY KEY CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  user_id uuid NOT NULL
);
INSERT INTO money.wallets (wallet, user_id)
SELECT DISTINCT ON (wallet) wallet, user_id FROM money.promises ORDER BY wallet, id;

-- A no by name is for good, also where the first question arrives after the second one.
CREATE TABLE money.refused (
  room text NOT NULL,
  key text NOT NULL,
  code text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room, key)
);

-- What had been signed before and contradicts what stands here. Nothing new leaves its wallet until neither of the two can go any more.
CREATE TABLE money.held (
  room text NOT NULL,
  key text NOT NULL,
  user_id uuid NOT NULL,
  wallet text NOT NULL,
  nonce text NOT NULL,
  units numeric(38, 0) NOT NULL,
  dies_at bigint NOT NULL,
  why text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  over_at timestamptz,
  PRIMARY KEY (room, key)
);
CREATE INDEX held_wallet ON money.held (wallet) WHERE over_at IS NULL;

-- A promise stands for a signature that exists, so only the network ends it.
ALTER TABLE money.promises ADD CONSTRAINT promises_ended_by_the_network CHECK (ended IS DISTINCT FROM 'never_signed');
