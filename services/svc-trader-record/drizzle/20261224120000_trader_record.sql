-- Addresses are lower-case hex text. Venue times are unix milliseconds, UTC. Everything here is public data.

CREATE TABLE trader_record.accounts (
  address text PRIMARY KEY CHECK (address ~ '^0x[0-9a-f]{40}$'),
  first_asked_at timestamptz NOT NULL DEFAULT now(),
  -- Set: new trades are stored as they happen.
  followed_at timestamptz,
  last_read_at timestamptz
);

-- `ord` keeps the venue's own order, which is the only thing that orders trades of the same millisecond.
CREATE TABLE trader_record.fills (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  tid bigint NOT NULL,
  -- Both sides of one trade can belong to the same address.
  side text NOT NULL CHECK (side IN ('B', 'A')),
  ord bigint NOT NULL,
  time_ms bigint NOT NULL,
  coin text NOT NULL,
  px numeric(38, 18) NOT NULL,
  sz numeric(38, 18) NOT NULL,
  start_position numeric(38, 18) NOT NULL,
  dir text NOT NULL,
  closed_pnl numeric(38, 18) NOT NULL,
  -- As the venue states it: the app's part is inside.
  fee numeric(38, 18) NOT NULL,
  app_fee numeric(38, 18) NOT NULL,
  fee_token text NOT NULL,
  crossed boolean NOT NULL,
  liquidated boolean NOT NULL,
  hash text NOT NULL,
  oid bigint NOT NULL,
  -- Set for a piece of a TWAP order.
  twap_id bigint,
  -- The app's address, set only when that app's own published file has this trade.
  app text,
  -- Since when an answer that reaches there lacks it, and no other has said so yet. Never set for what the venue has forgotten.
  unlisted_since timestamptz,
  -- Two answers some minutes apart did not have it, so it does not count. It stays all the same, and each new record gives it another
  -- chance: the venue forgets old trades, and what we threw away by mistake would be gone for good.
  set_aside boolean NOT NULL DEFAULT false,
  -- The venue gives every conversion of dust the id 0, so the id alone is not enough.
  PRIMARY KEY (address, tid, side, time_ms, coin),
  UNIQUE (address, ord)
);

-- After about a week the venue merges hourly payments into one row per day, stamped at midnight (`samples` set). Such a row
-- replaces the hours it covers; keeping both would count them twice.
CREATE TABLE trader_record.funding (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  coin text NOT NULL,
  time_ms bigint NOT NULL,
  amount numeric(38, 18) NOT NULL,
  position numeric(38, 18) NOT NULL,
  rate numeric(38, 18) NOT NULL,
  samples integer,
  -- As for trades.
  unlisted_since timestamptz,
  set_aside boolean NOT NULL DEFAULT false,
  PRIMARY KEY (address, coin, time_ms)
);

-- An entry has no number, and what the venue does by itself has a hash of zeros. So `entry` is the hash, the SHA-256 of all that is in
-- it, and which one it is of those that are alike.
CREATE TABLE trader_record.ledger_updates (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  time_ms bigint NOT NULL,
  entry text NOT NULL,
  hash text NOT NULL,
  type text NOT NULL,
  delta jsonb NOT NULL,
  -- As for trades.
  unlisted_since timestamptz,
  set_aside boolean NOT NULL DEFAULT false,
  PRIMARY KEY (address, time_ms, entry)
);

-- How far each source has been read. Moves in the same transaction as the rows it covers.
CREATE TABLE trader_record.read_progress (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  source text NOT NULL,
  read_to_ms bigint NOT NULL,
  -- Where a list of trades began when the venue last gave its beginning. What we hold from before that it has forgotten.
  begins_ms bigint,
  PRIMARY KEY (address, source)
);

CREATE TABLE trader_record.known_apps (
  address text PRIMARY KEY CHECK (address ~ '^0x[0-9a-f]{40}$'),
  name text NOT NULL,
  source text NOT NULL
);

-- What Arbitrum says about a deposit or withdrawal over the bridge. One transaction there can pay out to many.
CREATE TABLE trader_record.bridge_proofs (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  hash text NOT NULL,
  time_ms bigint NOT NULL,
  moves jsonb NOT NULL,
  PRIMARY KEY (address, hash)
);

-- A transfer as the list of the address on the other side states it. That never changes, and neither do the rates of a day.
CREATE TABLE trader_record.counterparts (
  address text NOT NULL,
  hash text NOT NULL,
  -- One transaction can hold several.
  position integer NOT NULL,
  time_ms bigint NOT NULL,
  delta jsonb NOT NULL,
  PRIMARY KEY (address, hash, position)
);
CREATE TABLE trader_record.funding_rates (
  coin text NOT NULL,
  day integer NOT NULL,
  rates jsonb NOT NULL,
  PRIMARY KEY (coin, day)
);

CREATE TABLE trader_record.records (
  id uuid PRIMARY KEY,
  address text NOT NULL REFERENCES trader_record.accounts (address),
  -- A mark for whoever asked, so that nobody takes all the places. Not their address.
  caller text NOT NULL,
  asked_from_ms bigint,
  state text NOT NULL CHECK (state IN ('reading', 'ready', 'failed')),
  step text NOT NULL DEFAULT 'waiting',
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  from_ms bigint,
  to_ms bigint,
  content_hash text,
  result jsonb,
  failure jsonb,
  CHECK ((state = 'ready') = (result IS NOT NULL AND content_hash IS NOT NULL)),
  CHECK ((state = 'failed') = (failure IS NOT NULL))
);
CREATE INDEX records_by_address ON trader_record.records (address);
-- Asking twice while a record is being built gives the same record.
CREATE UNIQUE INDEX records_one_at_a_time ON trader_record.records (address, COALESCE(asked_from_ms, -1)) WHERE state = 'reading';

-- What a finished record says never changes, even when more is read later.
CREATE TABLE trader_record.record_events (
  record_id uuid NOT NULL REFERENCES trader_record.records (id),
  seq integer NOT NULL,
  event jsonb NOT NULL,
  PRIMARY KEY (record_id, seq)
);

CREATE TABLE trader_record.record_files (
  record_id uuid NOT NULL REFERENCES trader_record.records (id),
  format text NOT NULL CHECK (format IN ('csv', 'pdf')),
  bytes bytea NOT NULL,
  sha256 text NOT NULL,
  -- Null: an unsigned overview.
  key_id text,
  PRIMARY KEY (record_id, format)
);
