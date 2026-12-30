-- A trader that somebody follows now, with practice money. The one that trades is svc-trade: here stands only what to hold, and why.
CREATE TABLE follow.follows (
  id uuid PRIMARY KEY,
  person uuid NOT NULL,
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  -- The answer they said yes to, and its terms. The answer itself may be deleted before the follow is over.
  look uuid NOT NULL,
  terms jsonb NOT NULL,
  verdict text NOT NULL,
  few boolean NOT NULL,
  says text NOT NULL,
  made_at timestamptz NOT NULL DEFAULT now(),
  -- All that is known of the trader since then (src/live.ts). Null: nobody asked yet what to hold.
  live jsonb,
  over text CHECK (over IN ('emptied')),
  over_at timestamptz,
  CHECK ((over IS NULL) = (over_at IS NULL))
);
CREATE INDEX follows_of_person ON follow.follows (person, made_at DESC);

-- Each trade of theirs since then, and what it led to. The follower reads it beside what their copy really did.
CREATE TABLE follow.heard (
  follow uuid NOT NULL REFERENCES follow.follows (id) ON DELETE CASCADE,
  n integer NOT NULL CHECK (n > 0),
  coin text NOT NULL,
  side text NOT NULL CHECK (side IN ('buy', 'sell')),
  price numeric(38, 18) NOT NULL,
  size numeric(38, 18) NOT NULL,
  traded_at timestamptz NOT NULL,
  heard_at timestamptz NOT NULL DEFAULT now(),
  -- What to hold after it. Null: another trade came before anybody asked.
  want numeric(38, 18),
  why text,
  PRIMARY KEY (follow, n)
);
