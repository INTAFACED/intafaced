-- trade.user_venue_margin_reads · when an account's margin was last read, and whether it held a position then
-- (src/venue/margin-use-watch.ts)
--
-- The margin watch reads the accounts that may hold a position first. After a restart it knows from here which those are,
-- and since when nobody could read them.

CREATE TABLE IF NOT EXISTS trade.user_venue_margin_reads (
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  sub_account text NOT NULL,
  open boolean NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (venue_id, owner, sub_account)
);
