SET LOCAL search_path TO strategy_lab;

-- One signed-in person. The number is the front door's own for them.

CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What was understood, waiting for a yes to exactly this.
CREATE TABLE drafts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  way_in text NOT NULL CHECK (way_in IN ('words', 'pine', 'code', 'format')),
  source text NOT NULL,
  strategy jsonb NOT NULL,
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  read_back jsonb NOT NULL,
  notes jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX drafts_by_account ON drafts (account_id, created_at);

-- Confirmed. Only these are tested, and they never change.
CREATE TABLE strategies (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  draft_id uuid NOT NULL REFERENCES drafts,
  way_in text NOT NULL,
  strategy jsonb NOT NULL,
  read_back jsonb NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, hash)
);

-- The candles and funding rates a test was made with, as they were. Prices stay the venue's own text inside the JSON.
CREATE TABLE candle_sets (
  id uuid PRIMARY KEY,
  source text NOT NULL CHECK (source = 'hyperliquid public history'),
  network text NOT NULL CHECK (network IN ('mainnet', 'pretend')),
  coin text NOT NULL,
  span_ms bigint NOT NULL,
  from_ms bigint NOT NULL,
  to_ms bigint NOT NULL CHECK (to_ms > from_ms),
  candles jsonb NOT NULL,
  candle_count integer NOT NULL,
  funding jsonb NOT NULL,
  size_decimals smallint NOT NULL CHECK (size_decimals BETWEEN 0 AND 18),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Hourly funding rates are public and never change, so they are collected once for everybody.
CREATE TABLE candles (
  network text NOT NULL,
  coin text NOT NULL,
  span_ms bigint NOT NULL,
  open_ms bigint NOT NULL,
  -- As the venue writes them.
  o text NOT NULL,
  h text NOT NULL,
  l text NOT NULL,
  c text NOT NULL,
  v text NOT NULL,
  PRIMARY KEY (network, coin, span_ms, open_ms)
);
-- The one stretch without a hole that was read. The venue gives out only its newest 5,000 of each length; what is here stays.
CREATE TABLE candles_known (
  network text NOT NULL,
  coin text NOT NULL,
  span_ms bigint NOT NULL,
  from_ms bigint NOT NULL,
  to_ms bigint NOT NULL,
  PRIMARY KEY (network, coin, span_ms)
);

CREATE TABLE funding_rates (
  network text NOT NULL,
  coin text NOT NULL,
  hour_ms bigint NOT NULL,
  rate numeric(38, 18) NOT NULL,
  PRIMARY KEY (network, coin, hour_ms)
);
-- The one stretch of hours that was asked for. An hour inside it without a rate is one the venue has none for.
CREATE TABLE funding_known (
  network text NOT NULL,
  coin text NOT NULL,
  from_ms bigint NOT NULL,
  to_ms bigint NOT NULL,
  PRIMARY KEY (network, coin)
);

CREATE TABLE ideas (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  name text NOT NULL,
  coin text NOT NULL,
  span_ms bigint NOT NULL,
  test_from date NOT NULL,
  -- Also the first held-back day.
  test_to date NOT NULL CHECK (test_to > test_from),
  held_to date NOT NULL CHECK (held_to >= test_to),
  test_set uuid NOT NULL REFERENCES candle_sets,
  held_set uuid REFERENCES candle_sets,
  tries_elsewhere integer NOT NULL CHECK (tries_elsewhere >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((held_set IS NULL) = (held_to = test_to))
);
CREATE INDEX ideas_by_market ON ideas (account_id, coin);
CREATE INDEX ideas_by_account ON ideas (account_id, created_at DESC);

-- Every day of a market an account has seen. The primary key is what makes a held-back day usable once.
CREATE TABLE seen_days (
  account_id uuid NOT NULL REFERENCES accounts,
  coin text NOT NULL,
  day date NOT NULL,
  how text NOT NULL CHECK (how IN ('test', 'final')),
  idea_id uuid NOT NULL REFERENCES ideas,
  PRIMARY KEY (account_id, coin, day)
);

CREATE TABLE tests (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  idea_id uuid NOT NULL REFERENCES ideas,
  strategy_id uuid NOT NULL REFERENCES strategies,
  coin text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('try', 'final')),
  -- Of the strategy, the money and the costs: the same test again finds the same row.
  spec_hash text NOT NULL CHECK (spec_hash ~ '^[0-9a-f]{64}$'),
  try_number integer NOT NULL CHECK (try_number > 0),
  money numeric(38, 18) NOT NULL CHECK (money > 0),
  venue_fee_bps numeric(20, 8) NOT NULL,
  app_fee_bps numeric(20, 8) NOT NULL,
  app_fee_label text NOT NULL,
  spread_bps numeric(20, 8) NOT NULL,
  slippage_bps numeric(20, 8) NOT NULL,
  delay_ms integer NOT NULL,
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  worked_on_at timestamptz,
  failure_code text,
  failure_detail text,
  net numeric(38, 18),
  report jsonb,
  -- What was found. The verdict is not stored: later tries change it.
  facts jsonb,
  skipped jsonb,
  skipped_count integer,
  curve jsonb,
  -- The money at every candle's close. What several markets did together is worked out from this, never from the curve, which is thinned out
  -- for drawing.
  equity jsonb,
  -- How much can be lost, worked out with the test.
  loss jsonb,
  -- Return per candle over its spread: a statistic for the luck check, not money.
  sharpe double precision,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((state = 'done') = (report IS NOT NULL AND facts IS NOT NULL AND net IS NOT NULL)),
  CHECK ((state = 'failed') = (failure_code IS NOT NULL)),
  UNIQUE (idea_id, kind, spec_hash)
);
CREATE UNIQUE INDEX one_final_per_idea ON tests (idea_id) WHERE kind = 'final';
CREATE INDEX tests_by_market ON tests (account_id, coin);
CREATE INDEX tests_running ON tests (started_at) WHERE state = 'running';

CREATE TABLE test_trades (
  test_id uuid NOT NULL REFERENCES tests,
  n integer NOT NULL,
  side text NOT NULL CHECK (side IN ('long', 'short')),
  size numeric(38, 18) NOT NULL,
  decided_at timestamptz NOT NULL,
  opened_at timestamptz NOT NULL,
  open_price numeric(38, 18) NOT NULL,
  closed_at timestamptz NOT NULL,
  close_price numeric(38, 18) NOT NULL,
  exit text NOT NULL,
  fees numeric(38, 18) NOT NULL,
  funding numeric(38, 18) NOT NULL,
  net numeric(38, 18) NOT NULL,
  PRIMARY KEY (test_id, n)
);
