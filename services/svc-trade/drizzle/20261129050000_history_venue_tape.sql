-- intafaced:destructive history_datasets.market_id drops NOT NULL: a venue market's file names venue_id instead; the new history_datasets_one_source_ck requires exactly one of the two, so no file loses its source
-- Historical market data downloads on the launch desk (RC-cex-spot-05; J-cex-spot-15 #10): with our own book off, the
-- files are the venue's public prints and book on a market we list, as svc-trade read them (src/spot/venue-history.ts).
-- Public market data only: no account identifier, no order id.

-- A file is of one of our own markets or of one venue's market, never both.
ALTER TABLE trade.history_datasets ALTER COLUMN market_id DROP NOT NULL;
ALTER TABLE trade.history_datasets ADD COLUMN IF NOT EXISTS venue_id text;
ALTER TABLE trade.history_datasets DROP CONSTRAINT IF EXISTS history_datasets_one_source_ck;
ALTER TABLE trade.history_datasets
  ADD CONSTRAINT history_datasets_one_source_ck CHECK ((market_id IS NULL) <> (venue_id IS NULL));

-- Each public print the venue published, once, numbered in the order svc-trade first read it.
CREATE TABLE IF NOT EXISTS trade.history_venue_prints (
  sequence bigserial PRIMARY KEY,
  venue_id text NOT NULL,
  symbol text NOT NULL,
  trade_id text NOT NULL,
  price numeric NOT NULL CHECK (price > 0),
  qty numeric NOT NULL CHECK (qty > 0),
  taker_side text CHECK (taker_side IN ('buy', 'sell')),
  traded_at timestamptz NOT NULL,
  read_at timestamptz NOT NULL,
  CONSTRAINT history_venue_prints_trade_uq UNIQUE (venue_id, symbol, trade_id)
);
CREATE INDEX IF NOT EXISTS history_venue_prints_market_traded_idx
  ON trade.history_venue_prints (venue_id, symbol, traded_at);

-- Per market and UTC day of the read: the reads that kept a new print, and how many of them also returned a print
-- already kept (so nothing could fall between them).
CREATE TABLE IF NOT EXISTS trade.history_venue_reads (
  venue_id text NOT NULL,
  symbol text NOT NULL,
  day text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  reads integer NOT NULL CHECK (reads >= 0),
  unbroken integer NOT NULL CHECK (unbroken >= 0 AND unbroken <= reads),
  PRIMARY KEY (venue_id, symbol, day)
);

-- Where prints may be missing: between the newest print kept before a read that returned none already kept, and the
-- first print that read kept.
CREATE TABLE IF NOT EXISTS trade.history_venue_gaps (
  venue_id text NOT NULL,
  symbol text NOT NULL,
  after_sequence bigint NOT NULL,
  before_sequence bigint NOT NULL,
  found_at timestamptz NOT NULL,
  PRIMARY KEY (venue_id, symbol, before_sequence),
  CONSTRAINT history_venue_gaps_order_ck CHECK (after_sequence < before_sequence)
);

-- The venue's public book, captured at the owner's book interval, numbered in capture order.
CREATE TABLE IF NOT EXISTS trade.history_venue_book_snapshots (
  sequence bigserial PRIMARY KEY,
  venue_id text NOT NULL,
  symbol text NOT NULL,
  captured_at timestamptz NOT NULL,
  bids jsonb NOT NULL,
  asks jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS history_venue_book_snapshots_market_captured_idx
  ON trade.history_venue_book_snapshots (venue_id, symbol, captured_at);
