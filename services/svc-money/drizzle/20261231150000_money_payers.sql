-- What somebody has said about everything that leaves their wallet by the app. No row: nothing.
CREATE TABLE money.payers (
  user_id uuid PRIMARY KEY,
  -- Nothing new is agreed to since then.
  off_since timestamptz,
  -- The most that may leave in 24 hours. Empty: no limit.
  day_units numeric(38, 0) CHECK (day_units > 0),
  -- Another one that holds from then on. `next_from` without `next_units`: none.
  next_units numeric(38, 0) CHECK (next_units > 0),
  next_from timestamptz,
  CHECK (next_units IS NULL OR next_from IS NOT NULL)
);

-- What left somebody's Spending. Its own book is kept there: this one only counts, so that one limit holds for the card, the bank and the wallet together.
CREATE TABLE money.elsewhere (
  -- What the move is called there. The same move counts once.
  key text PRIMARY KEY,
  -- A day has two counts: everything, and money that is set aside for a bill.
  counts text NOT NULL CHECK (counts IN ('day', 'bill')),
  user_id uuid NOT NULL,
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  -- All of it that has come back so far.
  back numeric(38, 0) NOT NULL DEFAULT 0 CHECK (back >= 0 AND back <= units),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX elsewhere_user ON money.elsewhere (user_id, at DESC);
CREATE INDEX promises_user ON money.promises (user_id, id DESC);
