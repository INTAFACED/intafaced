-- trade.user_venue_entry_exits · the stop and target of an entry order that still rests on the person's own venue account,
-- on a venue that links no exits to an entry (src/venue/entry-exits.ts). Reversal: 20261203200000_user_venue_entry_exits.down.sql
--
-- Our engine reads the entry and, as each part fills, rests a reduce-only trigger order on that part at the venue, signed by
-- the protection key the person approved. Nothing here is a balance and nothing is posted. A row moves once, from waiting to
-- set, failed or cancelled, and its terms never change.

CREATE TABLE IF NOT EXISTS trade.user_venue_entry_exits (
  id uuid PRIMARY KEY,
  user_id text NOT NULL CONSTRAINT user_venue_entry_exits_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CONSTRAINT user_venue_entry_exits_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  -- The person's own client order id: one exit per id, so a retried save is the same exit.
  client_key text NOT NULL,
  -- The entry's own client order key.
  entry_key text NOT NULL,
  symbol text NOT NULL,
  kind text NOT NULL CONSTRAINT user_venue_entry_exits_kind_ck CHECK (kind IN ('take_profit', 'stop_loss')),
  side text NOT NULL CONSTRAINT user_venue_entry_exits_side_ck CHECK (side IN ('buy', 'sell')),
  trigger_price numeric(78, 18) NOT NULL CONSTRAINT user_venue_entry_exits_price_ck CHECK (trigger_price > 0),
  trigger_source text NOT NULL CONSTRAINT user_venue_entry_exits_source_ck CHECK (trigger_source IN ('mark', 'last')),
  -- The region of the request that saved it: trading from it is checked again, with the live level, before each order.
  region text NOT NULL,
  status text NOT NULL CONSTRAINT user_venue_entry_exits_status_ck CHECK (status IN ('waiting', 'set', 'failed', 'cancelled')),
  -- What the entry has filled that has no exit yet, as the engine last read it.
  unprotected numeric(78, 18) NOT NULL DEFAULT 0 CONSTRAINT user_venue_entry_exits_unprotected_ck CHECK (unprotected >= 0),
  failure text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS user_venue_entry_exits_client_uq ON trade.user_venue_entry_exits (user_id, client_key);
CREATE INDEX IF NOT EXISTS user_venue_entry_exits_waiting_idx ON trade.user_venue_entry_exits (created_at) WHERE status = 'waiting';
