-- Everything the on-chain desk keeps. The money, and the truth about it, are on the chain. What is here can be read again from there,
-- except orders that were signed and have not traded yet.

CREATE TABLE onchain_desk.app_data (
  hash text PRIMARY KEY,
  document text NOT NULL,
  uploaded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Swap and limit orders, exactly as signed. `uid` is a hash of the order, so the same order can never be in here twice.
CREATE TABLE onchain_desk.signed_orders (
  uid text PRIMARY KEY,
  wallet text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('swap', 'limit')),
  sell_token text NOT NULL,
  buy_token text NOT NULL,
  sell_units numeric(78, 0) NOT NULL CHECK (sell_units > 0),
  buy_units numeric(78, 0) NOT NULL CHECK (buy_units > 0),
  valid_to bigint NOT NULL,
  app_data text NOT NULL REFERENCES onchain_desk.app_data (hash),
  signature text NOT NULL,
  -- What we did about it. Whether it traded is in `fills`.
  state text NOT NULL DEFAULT 'stored' CHECK (state IN ('stored', 'open', 'cancelling', 'cancelled', 'refused', 'expired')),
  note text,
  cancel_signature text,
  attempts integer NOT NULL DEFAULT 0,
  -- How often the order book said it does not know an order whose cancellation was asked for.
  not_found integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX signed_orders_wallet ON onchain_desk.signed_orders (wallet, created_at DESC);
CREATE INDEX signed_orders_due ON onchain_desk.signed_orders (next_try_at) WHERE state IN ('stored', 'open', 'cancelling');

-- Repeated and stop orders that an account agreed to on the chain.
CREATE TABLE onchain_desk.plans (
  account text NOT NULL,
  plan text NOT NULL,
  handler text NOT NULL,
  salt text NOT NULL,
  static_input text NOT NULL,
  -- The last second it can trade.
  ends_at bigint NOT NULL,
  block_number bigint NOT NULL,
  tx_hash text NOT NULL,
  PRIMARY KEY (account, plan)
);
CREATE INDEX plans_ends_at ON onchain_desk.plans (ends_at);

-- Orders an account agreed to that this desk could not have made. They share the account, so they are shown and can be ended here.
CREATE TABLE onchain_desk.elsewhere (
  account text NOT NULL,
  plan text NOT NULL,
  handler text NOT NULL,
  salt text NOT NULL,
  block_number bigint NOT NULL,
  tx_hash text NOT NULL,
  PRIMARY KEY (account, plan)
);

-- Which order at CoW belongs to which plan. Its number is a hash of its content, so this never changes, whatever the chain does.
CREATE TABLE onchain_desk.offers (
  account text NOT NULL,
  digest text NOT NULL,
  plan text NOT NULL,
  -- The second it ends, which says which part it is.
  valid_to bigint NOT NULL,
  PRIMARY KEY (account, digest)
);
CREATE INDEX offers_plan ON onchain_desk.offers (account, plan);

-- Which wallet pays for which order.
CREATE TABLE onchain_desk.schedules (
  schedule text NOT NULL,
  epoch numeric(39, 0) NOT NULL,
  account text NOT NULL,
  wallet text NOT NULL,
  plan text NOT NULL,
  block_number bigint NOT NULL,
  revoked_block bigint,
  PRIMARY KEY (schedule, epoch)
);
CREATE INDEX schedules_wallet ON onchain_desk.schedules (wallet);
CREATE INDEX schedules_plan ON onchain_desk.schedules (account, plan);

-- Money that left a wallet for one part.
CREATE TABLE onchain_desk.fundings (
  schedule text NOT NULL,
  digest text NOT NULL,
  units numeric(78, 0) NOT NULL,
  block_number bigint NOT NULL,
  block_time bigint NOT NULL,
  tx_hash text NOT NULL,
  PRIMARY KEY (schedule, digest)
);

-- Trades, as the settlement contract reported them. Our orders trade in one go. One that was made elsewhere can trade in pieces.
CREATE TABLE onchain_desk.fills (
  uid text NOT NULL,
  digest text NOT NULL,
  owner text NOT NULL,
  sell_token text NOT NULL,
  buy_token text NOT NULL,
  sold numeric(78, 0) NOT NULL,
  bought numeric(78, 0) NOT NULL,
  block_number bigint NOT NULL,
  tx_hash text NOT NULL,
  -- How often we tried to find out which plan it belongs to.
  looked_for integer NOT NULL DEFAULT 0,
  log_index integer NOT NULL,
  PRIMARY KEY (uid, tx_hash, log_index)
);
CREATE INDEX fills_digest ON onchain_desk.fills (digest);
CREATE INDEX fills_owner ON onchain_desk.fills (owner);

-- Orders their owner made impossible on the chain.
CREATE TABLE onchain_desk.invalidated (
  uid text PRIMARY KEY,
  block_number bigint NOT NULL
);

-- The last block we counted, and the newest of ours that is final. Then every block we counted: each was named by the one after it, so
-- together they are one unbroken line, and we can walk back on it when the chain replaces blocks.
CREATE TABLE onchain_desk.scan_cursor (
  chain_id bigint PRIMARY KEY,
  block_number bigint NOT NULL,
  block_hash text NOT NULL,
  block_time bigint NOT NULL,
  final_number bigint NOT NULL DEFAULT 0
);
CREATE TABLE onchain_desk.scan_checkpoints (
  block_number bigint PRIMARY KEY,
  block_hash text NOT NULL,
  block_time bigint NOT NULL
);

-- Blocks whose own summary says that they may hold something of ours, and that showed nothing. A node can leave out what was reported
-- without a word, so they are asked again for some hours, less and less often.
CREATE TABLE onchain_desk.doubtful_blocks (
  block_number bigint PRIMARY KEY,
  block_hash text NOT NULL,
  block_time bigint NOT NULL,
  asked integer NOT NULL DEFAULT 0,
  next_ask_at timestamptz NOT NULL
);

-- Whose a wallet is: the person whose proof, signed by that wallet, is the newest. The key alone decides, so a wallet can move to another account.
CREATE TABLE onchain_desk.wallet_owners (
  wallet text PRIMARY KEY,
  person uuid NOT NULL,
  -- The second that the wallet signed. An older proof never takes it back.
  signed_at bigint NOT NULL,
  proven_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_owners_person ON onchain_desk.wallet_owners (person);
