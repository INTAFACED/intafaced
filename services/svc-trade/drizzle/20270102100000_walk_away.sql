-- How a person's trades stood when they walked away from them (src/venue/walk-away.ts). The row is there as long as we look whether that is still true: it
-- goes with the one message that it isn't, or when they send something themselves.
CREATE TABLE IF NOT EXISTS trade.user_venue_away (
  user_id text NOT NULL CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  sub_account text NOT NULL,
  left_at timestamptz NOT NULL,
  trades jsonb NOT NULL,
  worst numeric(38, 18) NOT NULL CHECK (worst >= 0),
  PRIMARY KEY (user_id, venue_id, owner, sub_account)
);
