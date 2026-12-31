-- Money that earns while it waits, in the person's own name. Nothing here is a balance: what they have, only the network says.

-- Whoever opened this part of the app, with the wallet the app gave them. Their money lies in `pool`.
CREATE TABLE savings.people (
  user_id uuid PRIMARY KEY,
  wallet text NOT NULL UNIQUE CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  pool text NOT NULL CHECK (pool ~ '^0x[0-9a-f]{40}$'),
  -- Since when more than enough lies in the wallet. A payday that is spent the same hour isn't put away first.
  over_since timestamptz,
  seen_at timestamptz NOT NULL DEFAULT now(),
  -- Only on the practice network, where each person has a pool of their own: what its borrower is meant to do next, and whether it was made.
  day text NOT NULL DEFAULT 'calm' CHECK (day IN ('calm', 'dry')),
  to_do text CHECK (to_do IN ('month', 'loss')),
  made boolean NOT NULL DEFAULT false
);

-- What somebody signs once. The highest number that was signed counts.
CREATE TABLE savings.plans (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES savings.people (user_id),
  wallet text NOT NULL,
  pool text NOT NULL,
  runner text NOT NULL,
  keep numeric(38, 0) NOT NULL CHECK (keep >= 0),
  most numeric(38, 0) NOT NULL CHECK (most > 0),
  number bigint NOT NULL,
  ends_at bigint NOT NULL,
  -- The two permits, where our contract wasn't allowed to move the tokens yet.
  permits boolean NOT NULL,
  permit_until bigint NOT NULL,
  dollars_nonce numeric(78, 0) NOT NULL,
  shares_nonce numeric(78, 0) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  signature text,
  signed_at timestamptz,
  for_dollars text,
  for_shares text,
  allow_sent_at timestamptz,
  off_at timestamptz,
  stop_signature text,
  stop_sent_at timestamptz,
  UNIQUE (user_id, number),
  CHECK ((signature IS NULL) = (signed_at IS NULL)),
  CHECK (off_at IS NULL OR signature IS NOT NULL)
);
CREATE INDEX plans_signed ON savings.plans (user_id, number DESC) WHERE signature IS NOT NULL;

-- One move. Our contract takes `run` once, so whatever is lost or repeated on the way, it can't happen twice. What became of it stands in `runs`.
CREATE TABLE savings.moves (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES savings.people (user_id),
  plan_id uuid NOT NULL REFERENCES savings.plans (id),
  wallet text NOT NULL,
  way text NOT NULL CHECK (way IN ('in', 'out')),
  -- All that the pool pays, whatever it is then. `units` is what was there when it was decided.
  everything boolean NOT NULL DEFAULT false,
  because text NOT NULL CHECK (because IN ('level', 'payment', 'off')),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  run text NOT NULL UNIQUE CHECK (run ~ '^0x[0-9a-f]{64}$'),
  -- It happens before this second of the network's clock, or never.
  before bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- What goes in is promised first where every payment from the wallet is. Without that it isn't sent.
  promised_at timestamptz,
  sent_at timestamptz,
  sent_tx text,
  problem text,
  -- It didn't happen and never will.
  over text CHECK (over IN ('pool_short', 'ran_out', 'wallet_off')),
  fee_wei numeric(38, 0),
  CHECK (sent_at IS NULL OR way = 'out' OR promised_at IS NOT NULL)
);
CREATE INDEX moves_person ON savings.moves (user_id, created_at DESC);
CREATE INDEX moves_open ON savings.moves (created_at) WHERE over IS NULL;

-- What somebody asked for before a payment. `move_id` is empty when the wallet had enough.
CREATE TABLE savings.fills (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES savings.people (user_id),
  given uuid NOT NULL,
  need numeric(38, 0) NOT NULL,
  move_id uuid REFERENCES savings.moves (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, given)
);

-- What the network shows, block by block. Everything after the last block that nothing can change is read anew each time.
CREATE TABLE savings.counted (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  final_block bigint NOT NULL,
  final_hash text NOT NULL,
  final_time bigint NOT NULL,
  head_block bigint NOT NULL,
  head_hash text NOT NULL,
  head_time bigint NOT NULL
);
-- What our contract did under a number.
CREATE TABLE savings.runs (
  run text NOT NULL,
  wallet text NOT NULL,
  way text NOT NULL,
  units numeric(38, 0) NOT NULL,
  tx text NOT NULL,
  block bigint NOT NULL,
  at bigint NOT NULL,
  PRIMARY KEY (run, wallet, way)
);
CREATE INDEX runs_block ON savings.runs (block);
-- Everything that changed how many shares of a pool somebody has. `gift`: moved by hand from one to another.
CREATE TABLE savings.flows (
  block bigint NOT NULL,
  log int NOT NULL,
  pool text NOT NULL,
  wallet text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'gift')),
  units numeric(38, 0) NOT NULL,
  shares numeric(78, 0) NOT NULL,
  PRIMARY KEY (block, log, wallet)
);
CREATE INDEX flows_wallet ON savings.flows (wallet, pool);
CREATE TABLE savings.losses (
  block bigint NOT NULL,
  log int NOT NULL,
  pool text NOT NULL,
  units numeric(38, 0) NOT NULL,
  at bigint NOT NULL,
  PRIMARY KEY (block, log)
);
CREATE INDEX losses_pool ON savings.losses (pool, block DESC);
