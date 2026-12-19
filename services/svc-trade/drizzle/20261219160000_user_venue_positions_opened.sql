-- trade.user_venue_positions_opened · when our own read first saw each open perpetual position
-- Reversal: 20261219160000_user_venue_positions_opened.down.sql
--
-- No venue read says when a position was opened, and fills page out after some days. The first read that sees a position
-- writes the venue's time of that read once; a read that no longer sees it removes the row, so a position opened again later
-- gets a new time. A position's address carries this time. It is not an amount, and no money decision rests on it.
CREATE TABLE IF NOT EXISTS trade.user_venue_positions_opened (
  venue_id text NOT NULL,
  owner text NOT NULL,
  sub_account text NOT NULL DEFAULT '',
  symbol text NOT NULL,
  side text NOT NULL CONSTRAINT user_venue_positions_opened_side_ck CHECK (side IN ('long', 'short')),
  opened_at timestamptz(3) NOT NULL,
  CONSTRAINT user_venue_positions_opened_pk PRIMARY KEY (venue_id, owner, sub_account, symbol, side)
);
