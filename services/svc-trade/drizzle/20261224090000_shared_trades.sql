-- trade.shared_trades · which trade on a practice exchange a link shows (src/venue/shared-trades.ts)
--
-- A link holds only the random code. Whose trade it is stays here, and its figures are worked out from the exchange's own
-- record each time somebody opens it. seen_at is the trade's last fill when it was shared: what came later is told apart.

CREATE TABLE IF NOT EXISTS trade.shared_trades (
  code text PRIMARY KEY,
  user_id text NOT NULL,
  venue_id text NOT NULL,
  owner text NOT NULL,
  market text NOT NULL,
  side text NOT NULL CHECK (side IN ('long', 'short')),
  opened_at timestamptz NOT NULL,
  seen_at timestamptz NOT NULL,
  was_open boolean NOT NULL,
  shared_at timestamptz NOT NULL,
  UNIQUE (venue_id, owner, market, side, opened_at, seen_at)
);
